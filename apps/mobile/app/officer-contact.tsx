import { DemoMessageEchoes } from '../src/components/DemoMessageEchoes';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { createOperationKeys } from '../../../src/lib/operationKey.js';
import { PinnedHeaderScreen } from '../src/components/PinnedHeader';
import { useRevealAboveKeyboard } from '../src/components/ScreenKeyboardReveal';
import { Text, TextInput } from '../src/components/Text';
import { Avatar, Body, Button, Heading, Screen, StateMessage } from '../src/components/ui';
import { useFormWords, type FormWords } from '../src/lib/formWords';
import { useHeldScreenScope } from '../src/lib/heldScreenScope';
import {
  OfficerConversationNotStarted,
  PEER_MESSAGE_LIMIT,
  officerRoleLine,
  peerInitials,
  peerReplyBody,
  type ContactableOfficer,
  type OfficerRoleWords,
  type OfficerStartRefusal,
} from '../src/lib/peerConversations';
import { defineRetainedSurface } from '../src/lib/resumeDraftHolder';
import { useNativeUi } from '../src/lib/useNativeUi';
import { useAlertAnnouncement } from '../src/lib/useAlertAnnouncement';
import { haptics } from '../src/services/haptics';
import { loadMyContactableOfficers, startMyOfficerConversation } from '../src/services/peerConversations';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../src/theme/tokens';
import { typeface } from '../src/theme/typeface';
import { useStepUpText } from '../src/lib/stepUpText';

// BUG-UG-NATIVE-NO-TWO-PERSON-OFFICER-CONVERSATIONS-20261118 (#9162),
// part 2: the website's "Write to an officer" (src/views/MessagesView.jsx
// OfficerContactSection and the first-message form). get_chapter_leadership()
// lists who the member may write to (canMessage, the set
// start_officer_conversation() accepts); picking one opens "First message to
// {name}", and the first send opens or reuses the pair's private conversation,
// which then opens on its own screen. Sends are online only: a refused first
// message keeps the draft and is never retried by itself.
// #9227: the person picked, the draft and a send in flight
// belong to the content, whose scope is held while a return to the app
// re-checks the session, so leaving the app and coming back keeps them.
export default function OfficerContactRoute() {
  const { mode, session, dashboard, organizationID, confirmedMembershipScope, sessionRestricted } = useApp();
  const { language, t } = useNativeUi();
  const scope = useHeldScreenScope(mode === 'booting', [session?.user.id], [organizationID, dashboard?.member.chapterID, confirmedMembershipScope]);
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const heading = t('Write to an officer');
  return (
    <PinnedHeaderScreen title={heading} screenName={heading} language={language}>
      {<OfficerContactContent key={scope} live={mode === 'authenticated'} />}
    </PinnedHeaderScreen>
  );
}

// The first message outlives the page (../src/lib/formWords.ts) with the person
// it is for, the last answer and the keys that keep a second Send from
// writing it twice.
// `unanswered` are the messages sent without an answer: the server
// asks who may be written to before it looks for a stored message, so a later
// refusal of the same message does not say that the first try was not sent.
type OperationKeys = ReturnType<typeof createOperationKeys>;
type FirstMessage = { draft: string; picked: ContactableOfficer | null; refusal: OfficerStartRefusal | 'unconfirmed' | null; operations: OperationKeys | null; unanswered: readonly string[] };
const BLANK: FirstMessage = { draft: '', picked: null, refusal: null, operations: null, unanswered: [] };
const written = (form: FirstMessage) => form.draft.trim() !== '';
const surface = defineRetainedSurface<FormWords<FirstMessage>>('officer-message');

type Directory = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; officers: ContactableOfficer[] };

function OfficerContactContent({ live }: { live: boolean }) {
  const { t } = useNativeUi();
  const [directory, setDirectory] = useState<Directory>({ phase: 'loading' });
  const [revision, setRevision] = useState(0);
  // A page that names one person (`to`) opens their form at once, if the list
  // read here still allows it; after that the choice is the reader's.
  const { to } = useLocalSearchParams<{ to?: string }>();
  const asked = useRef(typeof to === 'string' && to ? to : null);
  // The person picked was no longer on the fresh list (#9227 delta F1).
  const [pickGone, setPickGone] = useState(false);
  // One draft for the screen: a message refused for one officer carries over
  // to the next person picked.
  const opened = (id: string | undefined) => { if (id) { void haptics.success(); router.replace(`/peer-conversation/${id}` as never); } };
  const { form, sending, edit, begin } = useFormWords<FirstMessage, string>(surface, 'first-message', 'member-organization', BLANK, written, opened);
  const { draft, picked, refusal } = form;
  const alive = useRef(true);
  // #9772: one key per officer and first-message text, kept across every Send
  // of that text, so Send again after a lost answer opens the first
  // conversation instead of sending a second copy. Editing the text does not
  // drop it (#12224): returning to a text whose answer was lost reuses that
  // text's key, and a confirmed start settles only its own key. Emptying the
  // field is discarding the draft: it retires every unconfirmed key, so the
  // same words written again are a new message (#12236). The keys are kept with the draft, which a sign-out or another
  // account ends.
  const [ownKeys] = useState(() => createOperationKeys(randomUUID, { maxAgeMs: Infinity }));
  const operations = form.operations ?? ownKeys;
  // The session that pressed Send goes with the first message (#9203).
  const { session, sharedDemoVisit } = useApp();
  useEffect(() => () => { alive.current = false; }, []);
  const typedSend = useStepUpText<{ draft: string; picked: ContactableOfficer | null }>('officer-message',
    () => (draft.trim() ? { draft, picked } : null), (typed) => { edit({ draft: typed.draft, picked: typed.picked }); });
  // The send lives here, not in the form, so its answer still lands when the
  // form is off screen while the session is re-checked.
  const send = async (officer: ContactableOfficer) => {
    const body = peerReplyBody(draft);
    if (sending || body === null) return;
    if (sharedDemoVisit) {
      sharedDemoVisit.writeMessage(`officer:${officer.id}`, draft);
      edit({ draft: '', refusal: null });
      return;
    }
    const intent = `${officer.id}\n${body}`;
    const end = begin({ refusal: null, operations });
    if (!end) return;
    try {
      // The same words for another officer have not been sent to them.
      const conversation = await typedSend((typed) => peerReplyBody(typed.draft) === body && (!typed.picked || typed.picked.id === officer.id),
        () => startMyOfficerConversation(session, officer.id, draft, operations.keyFor(intent)), (error) => error instanceof OfficerConversationNotStarted);
      operations.settle(intent);
      end((now) => ({ ...now, draft: '', unanswered: now.unanswered.filter((sent) => sent !== intent) }), conversation.id);
      if (alive.current) opened(conversation.id);
    } catch (reason: unknown) {
      end((now) => (reason instanceof OfficerConversationNotStarted
        // Only "can't be messaged" leaves open what became of an earlier try of
        // the same words that got no answer; every other refusal is said as it is.
        ? { ...now, refusal: reason.reason === 'officer_unavailable' && now.unanswered.includes(intent) ? 'unconfirmed' : reason.reason }
        : { ...now, refusal: 'unconfirmed', unanswered: [...now.unanswered, intent] }));
      if (alive.current) void haptics.warning();
    }
  };
  useEffect(() => {
    // While the session is re-checked the old list is not trusted: the form
    // and the list wait for the list read after it (#9227 delta F1).
    if (!live) { setDirectory({ phase: 'loading' }); return undefined; }
    let current = true;
    setDirectory({ phase: 'loading' });
    void loadMyContactableOfficers().then(
      (officers) => { if (current) setDirectory({ phase: 'ready', officers }); },
      () => { if (current) setDirectory({ phase: 'error' }); },
    );
    return () => { current = false; };
  }, [live, revision]);
  useEffect(() => {
    if (!live || !asked.current || directory.phase !== 'ready') return;
    const named = directory.officers.find((officer) => officer.id === asked.current);
    asked.current = null;
    // Never redirect a saved message to the person named by a link.
    if (named && !picked && !draft && !sending) edit({ picked: named });
  }, [live, directory, picked, draft, sending, edit]);
  // The person picked, as the latest list read has them: the form shows only
  // for someone that read still allows. Someone it no longer lists is
  // dropped (the draft stays for the next person picked) once no send for
  // them is in flight.
  const allowed = picked && directory.phase === 'ready' ? directory.officers.find((officer) => officer.id === picked.id) ?? null : null;
  useEffect(() => {
    if (!picked || directory.phase !== 'ready' || allowed || sending) return;
    edit({ picked: null, refusal: null }); setPickGone(true);
  }, [picked, directory, allowed, sending, edit]);

  // While the session is re-checked nothing protected shows; what was picked
  // and typed waits here.
  if (allowed && live) {
    return <Screen>
      <DemoMessageEchoes messages={sharedDemoVisit?.messages.get(`officer:${allowed.id}`)} />
      <FirstOfficerMessage
        key={allowed.id}
        officer={allowed}
        draft={draft}
        onDraft={(value) => {
          if (!value.trim()) operations.clear();
          edit({ draft: value, operations, ...(value.trim() ? {} : { unanswered: [] }) });
        }}
        sending={sending}
        refusal={refusal}
        onSend={() => { void send(allowed); }}
        onChooseAgain={() => { edit({ picked: null, refusal: null }); setRevision((value) => value + 1); }}
      />
    </Screen>;
  }
  if (!live || directory.phase === 'loading') return <Screen><StateMessage loading title={t('Write to an officer')} body={t("Loading your campaign's officers…")} /></Screen>;
  if (directory.phase === 'error') {
    return <Screen>
      <StateMessage title={t('Write to an officer')} body={t("Your campaign's officers could not be loaded. Try again in a moment.")} />
      <Button label={t('Try again')} onPress={() => setRevision((value) => value + 1)} />
    </Screen>;
  }
  return <Screen>
    <Body muted>{t('Write privately to an officer or Admin of your campaign.')}</Body>
    {pickGone ? <Body>{t("This person can't be messaged here any more. Choose someone else from the list.")}</Body> : null}
    {directory.officers.length === 0
      ? <Body muted>{t('No officer or Admin of your campaign can be messaged yet.')}</Body>
      : <OfficerList officers={directory.officers} onPick={(officer) => { void haptics.select(); setPickGone(false); edit({ picked: officer }); }} />}
  </Screen>;
}

function OfficerList({ officers, onPick }: { officers: ContactableOfficer[]; onPick: (officer: ContactableOfficer) => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const words: OfficerRoleWords = {
    titleOnly: (title) => t('{title} · title only, no access', { title }),
    treasurer: t('Treasurer'),
    president: t('Campaign chair'),
    administrator: t('Admin'),
    organizationAdministrator: t('Organization Admin'),
  };
  return <View accessibilityLabel={t('Choose who to write to')} style={styles.list}>
    <Text style={[styles.listHeading, { color: theme.mutedForeground }]}>{t('Choose who to write to')}</Text>
    {officers.map((officer) => {
      const role = officerRoleLine(officer, words);
      return <Pressable
        key={officer.id}
        accessibilityRole="button"
        accessibilityLabel={t('Write to {name}', { name: officer.name })}
        accessibilityHint={role || undefined}
        onPress={() => onPick(officer)}
        style={({ pressed }) => [styles.row, { borderColor: theme.border, backgroundColor: pressed ? theme.muted : theme.card }]}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Avatar initials={peerInitials({ peerInitials: '', peerName: officer.name })} size={40} glowUserId={officer.id} /></View>
        <View style={styles.rowCopy}>
          <Text style={[styles.rowName, { color: theme.foreground }]}>{officer.name}</Text>
          {role ? <Text style={[styles.rowRole, { color: theme.mutedForeground }]}>{role}</Text> : null}
        </View>
        <Ionicons accessible={false} name="chevron-forward" size={18} color={theme.mutedForeground} />
      </Pressable>;
    })}
  </View>;
}

function FirstOfficerMessage({ officer, draft, onDraft, sending, refusal, onSend, onChooseAgain }: {
  officer: ContactableOfficer;
  draft: string;
  onDraft: (value: string) => void;
  sending: boolean;
  refusal: OfficerStartRefusal | 'unconfirmed' | null;
  onSend: () => void;
  onChooseAgain: () => void;
}) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const keyboardReveal = useRevealAboveKeyboard();
  const block = useRef<View>(null);
  const ready = peerReplyBody(draft) !== null && !sending;
  // The website's refusal words (rpcError.officer_*, inbox.startConversationError).
  const refusalText = refusal === 'officer_unavailable'
    ? t("Your message was not sent, because this person can't be messaged here any more. Choose someone else from the list.")
    : refusal === 'officer_contact_limit'
      ? t('Your message was not sent. You have started three new conversations in the last 24 hours. Try again tomorrow, or continue a conversation you already have.')
      : refusal === 'not_started' ? t("The conversation couldn't be started. Your message is still here; try again.")
        : refusal === 'unconfirmed' ? t('We could not confirm that your message was sent. Check the conversation before sending again.') : null;
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // spoken on both platforms; each send clears it first, so a second refusal
  // is spoken again (#10918).
  useAlertAnnouncement(refusalText);
  return <View style={styles.form}>
    <Heading level={2}>{t('First message to {name}', { name: officer.name })}</Heading>
    <View ref={block} style={styles.dock}>
      <View style={[styles.composer, { backgroundColor: theme.input, borderColor: theme.border }]}>
        <TextInput
          accessibilityLabel={t('Write to {name}', { name: officer.name })}
          multiline
          maxLength={PEER_MESSAGE_LIMIT}
          editable={!sending}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          value={draft}
          onChangeText={onDraft}
          onFocus={() => keyboardReveal.reveal(block.current)}
          onBlur={() => keyboardReveal.release(block.current)}
          placeholder={t('Write a private message…')}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { color: theme.foreground }]}
        />
      </View>
      <Text style={[styles.counter, { color: theme.mutedForeground }]}>{draft.length.toLocaleString(locale)}/{PEER_MESSAGE_LIMIT.toLocaleString(locale)}</Text>
      <Text style={[styles.visibility, { color: theme.mutedForeground }]}>{t('A conversation with one officer or worker: only you and {name} can read it. Committee members, other officers and your employer cannot.', { name: officer.name })}</Text>
      <Button label={sending ? t('Sending message') : t('Send message')} busy={sending} disabled={!ready} onPress={onSend} />
      {refusalText ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{refusalText}</Text> : null}
      <Button label={t('Choose someone else')} variant="secondary" disabled={sending} onPress={onChooseAgain} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm, paddingTop: spacing.sm },
  listHeading: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  row: { minHeight: 64, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowCopy: { flex: 1, gap: 1 },
  rowName: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  rowRole: { fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
  form: { gap: spacing.md },
  dock: { gap: spacing.sm },
  composer: { minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: 2 },
  input: { flex: 1, minHeight: minimumTouchTarget * 2 - 4, maxHeight: 200, paddingVertical: 10, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
  counter: { alignSelf: 'flex-end', fontSize: 11, lineHeight: 15, ...typeface.control },
  visibility: { fontSize: 12, lineHeight: 17, ...typeface.bodyMedium },
});
