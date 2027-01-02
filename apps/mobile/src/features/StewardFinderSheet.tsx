import type { ComponentProps, RefObject } from 'react';
import { DemoMessageEchoes } from '../components/DemoMessageEchoes';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Modal } from '../components/AdaptiveModal';
import { Text, TextInput } from '../components/Text';

import { LengthCounter } from '../components/LengthCounter';
import { ReadingPanes } from '../components/ReadingPanes';
import { Body, Button, Card, Heading, Screen, StateMessage } from '../components/ui';
import { PREVIEW_STEWARD_ROSTER } from '../data/preview';
import { ProfilePhoto } from './ProfilePhoto';
import { photoAccess } from '../services/profilePhoto';
import { withReadDeadline } from '../lib/readDeadline';
import {
  MEMBER_MESSAGE_MAX_LENGTH,
  normalizeMemberStewardRoster,
  startSelectedStewardConversation,
  type MemberStewardCard,
} from '../lib/memberOrgContract';
import { newOperationID } from '../lib/conversationNamedItems';
import { nativeStewardContactRoute } from '../lib/messageWorkflow';
import { useStewardUnions } from './useStewardUnions';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { createOperationKeys, type OperationKeys } from '../lib/operationKey';
import { sheetStageEdges, useReadingRegions, WindowEdges } from '../lib/readingRegions';
import { useReduceMotion } from '../lib/reduceMotion';
import { useToolKeyboardTop } from '../lib/toolKeyboard';
import { useWindowBottomInset } from '../lib/windowInsets';
import { memberOrgPort, memberOrgPortForSession } from '../services/memberOrgPort';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { overlayDim } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
import { useHeldScreenScope } from '../lib/heldScreenScope';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
export const STEWARD_FINDER_TITLE = 'Find the committee';
export const ORG_STRUCTURE_ROUTE = '/feature/org-structure';

function StewardName({ steward }: { steward: MemberStewardCard }) {
  return <View style={styles.identity}>
    <ProfilePhoto name={steward.name} userId={steward.id} size={minimumTouchTarget} />
    <View style={{ flex: 1 }}><Heading level={3}>{steward.name}</Heading></View>
  </View>;
}

// The full searchable/contact list is still the Home action. The preview
// only reads confirmed chapter members and does not copy contact details.
export function StewardPreview({ onOpen }: { onOpen: () => void }) {
  const app = useApp();
  const access = photoAccess(app);
  return access ? <ChapterPreview key={JSON.stringify([access.viewerId, app.organizationID, access.chapterId, app.authorizedRoles])}
    chapterId={access.chapterId} onOpen={onOpen} /> : null;
}

function ChapterPreview({ chapterId, onOpen }: { chapterId: string; onOpen: () => void }) {
  const { t } = useNativeUi();
  const [roster, setRoster] = useState<MemberStewardCard[]>([]);
  useEffect(() => {
    let current = true;
    void withReadDeadline(memberOrgPort.loadStewardRoster()).then((data) => {
      if (current) setRoster(normalizeMemberStewardRoster(data).filter((row) => row.chapterID === chapterId).slice(0, 2));
    }).catch(() => { if (current) setRoster([]); });
    return () => { current = false; };
  }, [chapterId]);
  if (!roster.length) return null;
  return <Card>
    <Heading level={2}>{t('The committee')}</Heading>
    {roster.map((steward) => <StewardName key={steward.id} steward={steward} />)}
    <Button label={t('Find the committee')} variant="secondary" onPress={onOpen} />
  </Card>;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; stewards: MemberStewardCard[] }
  | { kind: 'error' };

// The first message to a selected organizer who has no bound thread yet.
type Composer = {
  stewardID: string;
  draft: string;
  phase: 'editing' | 'sending' | 'error';
  message: NativeUiKey | null;
  // The send this message is in. It can end after the sheet was closed.
  sending?: symbol;
  // #15782: one key per text, kept with the message until it is sent, so sending
  // it again after a lost answer is the same message.
  keys?: OperationKeys;
};

// #16042: closing the sheet took the message with it. It is kept for each
// steward it was written to, until it is sent or cancelled.
type FirstMessages = { open: string | null; drafts: Record<string, Composer> };
const firstMessageSurface = defineRetainedSurface<FirstMessages>('steward-first-message');
const NOT_CONFIRMED = 'We couldn’t confirm whether your message was sent. Your draft is still here. You can send it again. If it already arrived, it is not sent twice.' satisfies NativeUiKey;

function withoutMessage(now: FirstMessages, stewardID: string): FirstMessages | null {
  const drafts = { ...now.drafts };
  delete drafts[stewardID];
  if (Object.keys(drafts).length === 0) return null;
  return { open: now.open === stewardID ? null : now.open, drafts };
}

/** What stays when the sheet goes: only messages with words in them. */
function writtenMessages(now: FirstMessages | null): FirstMessages | null {
  if (!now) return null;
  const drafts: FirstMessages['drafts'] = {};
  for (const [stewardID, draft] of Object.entries(now.drafts)) {
    // Nobody saw how a running send ended, so its words come back as not confirmed.
    if (draft.phase === 'sending') drafts[stewardID] = { ...draft, phase: 'error', message: NOT_CONFIRMED };
    else if (draft.draft.trim()) drafts[stewardID] = draft;
  }
  if (Object.keys(drafts).length === 0) return null;
  return { open: now.open !== null && now.open in drafts ? now.open : null, drafts };
}

/**
 * The worker's own campaign organizers, with one Contact action per organizer and
 * the route on to the wider organization structure
 * (REQ-UG-MEMBER-FIND-MY-STEWARD-HOME-ENTRY-20260922). It is a sheet rather
 * than a sixth tab, and it opens from Home in both the prototype tiles and the
 * authenticated Quick actions.
 */
export function StewardFinderSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const actor = useApp();
  // Confirmed membership selection retires immediately, even without a dashboard or staff answer.
  const membership = useHeldScreenScope(actor.confirmedMembershipScope == null, [actor.session?.user.id], [actor.confirmedMembershipScope], true);
  const owner = useHeldScreenScope(actor.mode === 'booting' || (actor.mode === 'authenticated' && !actor.dashboard), [actor.session?.user.id, open, membership], [actor.mode, actor.dashboard?.member?.chapterID], true);
  const scope = useHeldScreenScope(actor.mode === 'booting' || (actor.mode === 'authenticated' && (!actor.dashboard || actor.staffScopeAvailable === false)), [owner], [actor.organizationID, actor.authorizedRoles], true);
  return <FullStewardFinderSheet key={scope} open={open} onClose={onClose} />;
}

function FullStewardFinderSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const theme = useTheme();
  const windowBottomInset = useWindowBottomInset();
  // The keyboard covered Send and Cancel, and nothing closed it. The sheet
  // rides above it, as the shared sheet does, and the list moves just far
  // enough to show the message with its buttons.
  const list = useRef<ScrollView>(null);
  const listOffset = useRef(0);
  const message = useRef<View>(null);
  const showMessage = useCallback(() => {
    const frame = list.current?.getNativeScrollRef?.();
    const block = message.current;
    if (!frame || !block || !Keyboard.isVisible()) return;
    frame.measureInWindow((_fx: number, top: number, _fw: number, height: number) => {
      block.measureInWindow((_x, blockTop, _width, blockHeight) => {
        const hidden = Math.min(blockTop + blockHeight + spacing.sm - (top + height), blockTop - top);
        if (hidden > 0) list.current?.scrollTo({ y: listOffset.current + hidden, animated: false });
      });
    });
  }, []);
  useEffect(() => {
    const heard = [Keyboard.addListener('keyboardDidShow', showMessage), Keyboard.addListener('keyboardDidChangeFrame', showMessage)];
    return () => { for (const listener of heard) listener.remove(); };
  }, [showMessage]);
  // Like the shared BottomSheet, it stays on one side of a fold or hinge (#15492).
  const window = useWindowDimensions();
  // The keyboard covers the home bar, so the sheet keeps no room for it then.
  const typing = useToolKeyboardTop(Platform.OS === 'ios') < window.height;
  const safe = sheetStageEdges(window, useContext(WindowEdges), useReadingRegions(window.width, window.height));
  const reduceMotion = useReduceMotion();
  const { session, dashboard, mode, refresh, authorizedRoles, confirmedMembershipScope, organizationID, staffScopeAvailable, sharedDemoVisit, sessionRestricted } = useApp();
  const stewardUnions = useStewardUnions(dashboard?.conversations ?? [], false);
  const { language, t } = useNativeUi();
  const selection = confirmedMembershipScope?.length === 1 ? confirmedMembershipScope[0] : null;
  // Only use role-specific guidance after the confirmed scope and the data for it agree.
  const scopeReady = Boolean(selection?.organizationID) && selection?.organizationID === organizationID
    && selection?.chapterID === dashboard?.member.chapterID && staffScopeAvailable;
  const chapterTerm = useMemberChapterLabel(open && scopeReady && !sessionRestricted && language === 'en');
  const chapterless = selection?.chapterID === null;
  const canNameSteward = authorizedRoles.includes('admin');
  let emptyTitle = t('Committee information is unavailable right now');
  let emptyBody = t('Check again after confirming your membership.');
  if (scopeReady) {
    emptyTitle = chapterless ? t('You don’t have a campaign yet') : t('No committee member is assigned to your campaign yet');
    emptyBody = chapterless
      ? (canNameSteward
        ? t('Create a campaign on the website before assigning a committee member.')
        : t('Your organization’s Admin can help you join a campaign.'))
      : (canNameSteward
        ? t('On the website, open Roles, units and committees in Admin to assign a committee member.')
        : t('Your campaign Admin can name a committee member.'));
  }
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [messages, changeMessages] = useClosedSheetWords(firstMessageSurface, 'sheet', 'member-chapter');
  const composer = messages?.open ? messages.drafts[messages.open] ?? null : null;
  // Also when it opens: a sheet just opened has no send of its own running.
  useEffect(() => { changeMessages(writtenMessages); return () => changeMessages(writtenMessages); }, [changeMessages]);
  const changeComposer = (stewardID: string, change: (draft: Composer) => Composer | null) => changeMessages((now) => {
    const draft = now?.drafts[stewardID];
    if (!now || !draft) return now;
    const next = change(draft);
    return next ? { ...now, drafts: { ...now.drafts, [stewardID]: next } } : withoutMessage(now, stewardID);
  });
  // Bumped on cancel and close, so a reply that lands after the member backed
  // out never navigates them anywhere.
  const sendToken = useRef(0);
  useLayoutEffect(() => () => { sendToken.current += 1; }, []);

  const load = useCallback(async () => {
    if (mode === 'preview') {
      setState({ kind: 'ready', stewards: PREVIEW_STEWARD_ROSTER });
      return;
    }
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', stewards: normalizeMemberStewardRoster(await memberOrgPort.loadStewardRoster()) });
    } catch {
      setState({ kind: 'error' });
    }
  }, [mode]);

  // Reload on open: the short Home preview may have been shown before a
  // roster or contact preference changed.
  useEffect(() => { if (open) void load(); }, [open, load]);

  const close = () => {
    sendToken.current += 1;
    onClose();
  };

  const openOrgStructure = () => {
    void haptics.select();
    close();
    router.push(ORG_STRUCTURE_ROUTE as never);
  };

  const contactSteward = async (steward: MemberStewardCard) => {
    void haptics.select();
    const asked = sendToken.current;
    const opens = await stewardUnions.settled();
    if (sendToken.current !== asked) return;
    // The selected steward's own conversation, never the other steward's and
    // never the shared canonical thread.
    const route = nativeStewardContactRoute(dashboard?.conversations ?? [], steward.id, opens);
    if (route.kind === 'conversation') {
      close();
      router.push(`/conversation/${route.conversationID}` as never);
      return;
    }
    // No thread with this organizer yet: write the first message here, bound to
    // them. Never the generic Messages composer, which starts an unbound thread.
    sendToken.current += 1;
    changeMessages((now) => ({ open: steward.id,
      drafts: { [steward.id]: { stewardID: steward.id, draft: '', phase: 'editing', message: null }, ...now?.drafts } }));
  };

  const cancelComposer = () => {
    sendToken.current += 1;
    if (composer) changeComposer(composer.stewardID, () => null);
  };

  const sendFirstMessage = async () => {
    if (!open || !composer || composer.phase === 'sending') return;
    if (mode === 'preview') {
      changeComposer(composer.stewardID, (draft) => ({ ...draft, phase: 'error', message: 'The demo cannot start a conversation with a specific organizer. Sign in to message them.' }));
      return;
    }
    if (mode !== 'authenticated') return;
    if (sharedDemoVisit) {
      sharedDemoVisit.writeMessage(`steward:${composer.stewardID}`, composer.draft);
      changeComposer(composer.stewardID, (now) => ({ ...now, draft: '', phase: 'editing', message: null }));
      return;
    }
    const token = sendToken.current + 1;
    sendToken.current = token;
    const { stewardID, draft } = composer;
    const keys = composer.keys ?? createOperationKeys(newOperationID, { maxAgeMs: Infinity });
    const sending = Symbol('sending');
    changeComposer(stewardID, (now) => ({ ...now, phase: 'sending', message: null, sending, keys }));
    const port = memberOrgPortForSession(session);
    const { writer } = port;
    try {
      const started = await startSelectedStewardConversation(port, stewardID, draft, keys.keyFor(draft.trim()));
      // Accepted: a missing continuation proof, or a sheet that was closed
      // meanwhile, must never offer this draft again.
      changeComposer(stewardID, (now) => (now.sending === sending ? null : now));
      if (sendToken.current !== token) return;
      const current = await writer.isCurrent();
      if (!current) return;
      if (sendToken.current !== token) return;
      void haptics.success();
      // Pull the new binding into the inbox so the next Contact reuses it.
      await refresh().catch(() => undefined);
      const stillCurrent = await writer.isCurrent();
      if (!stillCurrent) return;
      if (sendToken.current !== token) return;
      close();
      router.push(`/conversation/${started.conversationID}` as never);
    } catch {
      const proof = await writer.check();
      if (proof === 'changed') return;
      // Cancelled or sent again since then: not this send's words any more.
      changeComposer(stewardID, (now) => (now.sending === sending ? { ...now, phase: 'error', message: NOT_CONFIRMED, sending: undefined } : now));
    }
  };

  return (
    <Modal
      visible={open}
      transparent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={close}
      accessibilityViewIsModal
    >
      <View style={styles.scrim}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Close Find the committee')} onPress={close} style={StyleSheet.absoluteFill} />
        <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={[styles.stage, {
          marginLeft: safe.left, marginRight: safe.right, marginTop: safe.top,
          marginBottom: Math.max(0, safe.bottom - windowBottomInset),
        }]}>
        {/* #9608: the window's live bottom safe area (src/lib/windowInsets.ts).
            Opened from Home, a tab scene, the inset hook also counted the tab
            bar the modal covers and left a blank strip under the list. */}
        <View style={[styles.sheet, { backgroundColor: theme.background, paddingBottom: (typing ? 0 : windowBottomInset) + spacing.lg }]}>
          <View style={styles.sheetHead}>
            {/* #9608: the title shrinks and fits its longest word, so at the largest text size it wraps
                and never pushes the close control off the sheet. */}
            <View style={styles.sheetTitle}><Heading level={2} fitWords>{t(STEWARD_FINDER_TITLE)}</Heading></View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Close Find the committee')}
              onPress={close}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={22} color={theme.foreground} />
            </Pressable>
          </View>
          {/* "handled": the first press on Send sends; it only closed the keyboard. */}
          <ScrollView ref={list} contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled"
            // Android gives the sheet its new height only after the keyboard's own event.
            onLayout={showMessage}
            scrollEventThrottle={16} onScroll={(event) => { listOffset.current = event.nativeEvent.contentOffset.y; }}>
            {state.kind === 'loading' ? (
              <StateMessage
                compact
                title={t('The committee list is loading')}
                body={t('Finding the committee.')}
              />
            ) : state.kind === 'error' ? (
              <StateMessage
                compact
                title={t('The committee list could not be loaded')}
                body={t('Check your connection and try again.')}
                action={<Button label={t('Try again')} onPress={() => { void load(); }} />}
              />
            ) : state.stewards.length === 0 ? (
              <StateMessage
                compact
                title={nativeChapterText(emptyTitle, chapterTerm, language)}
                body={nativeChapterText(emptyBody, chapterTerm, language)}
              />
            ) : (
              state.stewards.map((steward) => (
                <StewardCard
                  key={steward.id}
                  practice={composer?.stewardID === steward.id
                    ? sharedDemoVisit?.messages.get(`steward:${steward.id}`) : undefined}
                  steward={steward}
                  chapterTerm={chapterTerm}
                  onContact={() => { void contactSteward(steward); }}
                  composer={composer?.stewardID === steward.id ? composer : null}
                  onDraftChange={(draft) => changeComposer(steward.id, (now) => (now.phase === 'sending' ? { ...now, draft }
                    // Changed words are no longer the ones an earlier send carries.
                    : { ...now, draft, phase: 'editing', message: null, sending: undefined, keys: draft.trim() ? now.keys : undefined }))}
                  onSend={() => { void sendFirstMessage(); }}
                  onCancel={cancelComposer}
                  messageRef={message}
                  onMessageLayout={showMessage}
                />
              ))
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('See org structure')}
              onPress={openOrgStructure}
              style={({ pressed }) => [styles.secondaryAction, { borderColor: theme.border }, pressed ? { opacity: 0.82 } : null]}
            >
              <Ionicons name="git-branch-outline" size={20} color={theme.foreground} accessibilityElementsHidden />
              <Text style={[styles.secondaryActionText, { color: theme.foreground }]}>{t('See org structure')}</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.mutedForeground} accessibilityElementsHidden />
            </Pressable>
          </ScrollView>
        </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function StewardCard({ steward, chapterTerm, onContact, composer, onDraftChange, onSend, onCancel, messageRef, onMessageLayout, practice }: {
  practice?: ComponentProps<typeof DemoMessageEchoes>['messages'];
  steward: MemberStewardCard;
  chapterTerm: string | undefined;
  onContact: () => void;
  composer: Composer | null;
  onDraftChange: (draft: string) => void;
  onSend: () => void;
  onCancel: () => void;
  messageRef: RefObject<View | null>;
  onMessageLayout: () => void;
}) {
  const theme = useTheme();
  const { language, t } = useNativeUi();
  const where = steward.chapterLabel ?? nativeChapterText(t('Your campaign'), chapterTerm, language);
  const messageHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: MEMBER_MESSAGE_MAX_LENGTH });
  // Only the channels this organizer opted into. Shown, never dialled: campaign
  // work stays inside the app, so the app opens no mail or phone handler.
  const optedIn = [
    steward.contact.email === null ? null : t('Email: {email}', { email: steward.contact.email }),
    steward.contact.phone === null ? null : t('Phone: {phone}', { phone: steward.contact.phone }),
  ].filter((entry) => entry !== null);
  return (
    <Card>
      <StewardName steward={steward} />
      <DemoMessageEchoes messages={practice} />
      <Body muted>{`${t(steward.roleLabel === 'steward' ? 'Committee' : 'Role unavailable')} · ${where}`}</Body>
      {steward.acceptsAppointments ? <Body muted>{t('Takes one-on-ones')}</Body> : null}
      {optedIn.map((entry) => <Body key={entry} muted>{entry}</Body>)}
      {composer === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Contact {name}', { name: steward.name })}
          onPress={onContact}
          style={({ pressed }) => [styles.contact, { backgroundColor: theme.primary }, pressed ? { opacity: 0.82 } : null]}
        >
          <Text style={[styles.contactText, { color: theme.primaryForeground }]}>{t('Contact')}</Text>
        </Pressable>
      ) : (
        <View ref={messageRef} collapsable={false} onLayout={onMessageLayout} style={styles.composer}>
          <TextInput
            accessibilityLabel={t('First message to {name}', { name: steward.name })}
            accessibilityHint={messageHint}
            placeholder={t('Write to {name}', { name: steward.name })}
            placeholderTextColor={theme.quietForeground}
            value={composer.draft}
            onChangeText={onDraftChange}
            editable={composer.phase !== 'sending'}
            maxLength={MEMBER_MESSAGE_MAX_LENGTH}
            multiline
            style={[styles.composerInput, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }]}
          />
          <Body muted>{messageHint}</Body>
          <LengthCounter value={composer.draft} max={MEMBER_MESSAGE_MAX_LENGTH} />
          {composer.phase === 'error' && composer.message !== null ? (
            <Text accessibilityRole="alert" style={[styles.composerError, { color: theme.destructive }]}>{t(composer.message)}</Text>
          ) : null}
          <View style={styles.composerActions}>
            <Button label={t('Cancel')} variant="secondary" onPress={onCancel} />
            <Button
              label={t('Send')}
              onPress={onSend}
              busy={composer.phase === 'sending'}
              disabled={composer.draft.trim() === ''} disabledReason={t('Write a message before sending.')}
            />
          </View>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  // The shared overlay dim (theme/elevation.ts), as the chapter rail and the bottom sheet use
  // system rather than two depths.
  scrim: { flex: 1, backgroundColor: overlayDim },
  stage: { flex: 1, justifyContent: 'flex-end' },
  stepUp: { flex: 1 },
  sheet: { borderTopLeftRadius: radii.sheetRadius, borderTopRightRadius: radii.sheetRadius, maxHeight: '80%', paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sheetTitle: { flex: 1 },
  sheetBody: { gap: spacing.md, paddingBottom: spacing.md },
  closeButton: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  contact: { minHeight: minimumTouchTarget, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  contactText: { fontSize: 16, lineHeight: 21, ...typeface.controlStrong },
  composer: { gap: spacing.sm },
  composerInput: {
    minHeight: minimumTouchTarget * 2,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 16,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  composerError: { fontSize: 14, lineHeight: 19 },
  composerActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: minimumTouchTarget,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  secondaryActionText: { flex: 1, fontSize: 16, lineHeight: 21, ...typeface.controlStrong },
});
