import { randomUUID } from 'expo-crypto';
import { useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { createStewardMessageKeys, STEWARD_MESSAGE_LIMIT, stewardMessageWords, type StewardMessageFailure } from '../../../../src/lib/stewardMessages.js';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';
import { TextInput } from '../components/Text';
import { Body, Button, Card, Heading } from '../components/ui';
import { nativeUiText } from '../lib/nativeUiCopy';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { listMyStewardMessageRecipients, sendMyStewardMessage, type StewardMessagePurpose, type StewardMessageRecipient } from '../services/stewardMessages';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { useKeptOnCasePage } from './casePageKept';

type Read = { phase: 'loading' | 'none' | 'error' } | { phase: 'ready'; people: StewardMessageRecipient[] };
// A session check takes the card away and brings it back: its keys outlive it.
const operations = createStewardMessageKeys(() => randomUUID());
type Sent = { name: string; via: 'peer' | 'steward'; conversationId: string };

/**
 * #14158: one message from a Steward to a person the server names, the
 * website's StewardMessage on the phones. It says who gets it and who can read
 * it before anything is sent, shows exactly what is sent, and says so when
 * nobody can receive it. Where this person has no such message, or the server
 * has no such function yet, it draws nothing. With `fixed` the text goes as it
 * stands, in one tap. Key it to the case and the sign-in: nothing typed for
 * one belongs to another. `asked`: somebody pressed a button for this card, so
 * it always answers: no such message to send here reads as nobody who can
 * receive it.
 */
export function StewardMessageCard({ purpose, caseID = null, heading, intro, body, fixed = false, label, onSent, asked = false }: {
  purpose: StewardMessagePurpose;
  caseID?: string | null;
  heading: string;
  intro?: string;
  body: string;
  fixed?: boolean;
  label?: (name: string) => string;
  onSent?: () => void;
  asked?: boolean;
}) {
  const { language } = useNativeUi();
  const { session, sharedDemoVisit } = useApp();
  const theme = useTheme();
  const router = useRouter();
  const keyboardReveal = useRevealAboveKeyboard();
  const field = useRef<View>(null);
  const [read, setRead] = useState<Read>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // #15869: on a case page the person picked and the words typed outlive a new drawing of the card.
  const [picked, setPicked] = useKeptOnCasePage<{ id: string; name: string } | null>(caseID ?? '', `message to ${purpose}`, null);
  const pickedBefore = useRef(picked !== null);
  const [draft, setDraft] = useKeptOnCasePage<string | null>(caseID ?? '', `message ${purpose}`, null);
  const typedBefore = useRef(draft !== null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ reason: StewardMessageFailure; name: string } | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const sendingNow = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    // A list read again after a refusal keeps the card and the typed words.
    setRead((prior) => (prior.phase === 'ready' ? prior : { phase: 'loading' }));
    void listMyStewardMessageRecipients(purpose, caseID).then(
      (people) => { if (current) setRead((prior) => (people ? { phase: 'ready', people } : prior.phase === 'ready' ? prior : asked ? { phase: 'ready', people: [] } : { phase: 'none' })); },
      (error: { offered?: boolean } | null) => { if (current) setRead((prior) => (prior.phase === 'ready' ? prior : { phase: error?.offered === false && !asked ? 'none' : 'error' })); },
    );
    return () => { current = false; };
  }, [purpose, caseID, attempt, asked]);
  const people = read.phase === 'ready' ? read.people : [];
  const person = people.find((row) => row.id === picked?.id) ?? people[0] ?? null;
  const words = stewardMessageWords(language, person?.name ?? '');
  // An answer that came while this card was away is said once, on opening it,
  // whoever on the list it was sent to.
  const senderID = session?.user.id;
  const ready = read.phase === 'ready';
  useEffect(() => {
    const late = ready && (draft === null || typedBefore.current) ? operations.takeLate(senderID, { purpose, caseId: caseID, body: draft ?? body }) : null;
    if (late) { pickedBefore.current = false; setSent(late); setDraft(null); }
  }, [ready, senderID, purpose, caseID, body, draft, setDraft]);
  // Words kept for one person are not offered to another without saying that the first one is gone.
  const pickGone = ready && picked !== null && !people.some((row) => row.id === picked.id);
  useEffect(() => {
    if (!pickGone || !picked || !pickedBefore.current) return;
    pickedBefore.current = false;
    // No words wait for them: they were sent, or never written.
    if (draft === null) return;
    setFailure({ reason: 'recipient', name: picked.name });
  }, [pickGone, picked, draft]);
  const failureLine = failure ? stewardMessageWords(language, failure.name)[failure.reason] : null;
  // Drawn with the person's name; said without it.
  const aloud = stewardMessageWords(language, nativeUiText(language)('this person'));
  useAlertAnnouncement(failure ? aloud[failure.reason] : sent ? aloud.sent : null);
  if (read.phase === 'loading' || read.phase === 'none') return null;
  const member = purpose === 'member_share';
  const value = fixed ? body : draft ?? body;
  if (read.phase === 'error') return <Card>
    <Heading level={3}>{heading}</Heading>
    <Body accessibilityRole="alert">{words.unread}</Body>
    <Button label={words.retry} variant="secondary" fitWords onPress={() => setAttempt((count) => count + 1)} />
  </Card>;
  if (sent) return <Card>
    <Heading level={3}>{heading}</Heading>
    <Body>{stewardMessageWords(language, sent.name).sent}</Body>
    <Button label={words.open} variant="secondary" fitWords
      onPress={() => router.push((sent.via === 'peer' ? `/peer-conversation/${sent.conversationId}` : '/messages') as Href)} />
    {fixed ? null : <Button label={words.another} variant="quiet" fitWords onPress={() => { setSent(null); setDraft(null); }} />}
  </Card>;
  if (!person) return <Card>
    <Heading level={3}>{heading}</Heading>
    <Body>{member ? words.nobodyMember : words.nobody}</Body>
  </Card>;
  const send = async () => {
    if (sendingNow.current) return;
    const count = Array.from(value.trim()).length;
    if (count < 1 || count > STEWARD_MESSAGE_LIMIT) { setFailure({ reason: 'words', name: person.name }); return; }
    if (sharedDemoVisit) { setFailure({ reason: 'practice', name: person.name }); return; }
    const message = { purpose, caseId: caseID, recipientId: person.id, body: value };
    // The same words may have arrived while nobody was looking, also at somebody else.
    const late = operations.takeLate(senderID, message);
    if (late) { setFailure(null); setSent(late); setDraft(null); return; }
    const current = operations.start(senderID, { ...message, name: person.name });
    sendingNow.current = true; setSending(true); setFailure(null);
    try {
      const answer = await sendMyStewardMessage(session, { ...message, operationId: current.operationId });
      current.answered(answer, alive.current);
      if (!alive.current) return;
      void haptics.success();
      setSent({ name: person.name, via: answer.via, conversationId: answer.conversationId });
      setDraft(null);
      onSent?.();
    } catch (error: unknown) {
      const { answer, reason } = current.failed(error, alive.current);
      if (!alive.current) return;
      if (answer) { setSent(answer); setDraft(null); return; }
      setFailure({ reason, name: person.name });
      // Someone else may be able to receive it now.
      if (reason === 'recipient') setAttempt((count) => count + 1);
      void haptics.warning();
    } finally {
      sendingNow.current = false;
      if (alive.current) setSending(false);
    }
  };
  return <Card>
    <Heading level={3}>{heading}</Heading>
    {intro ? <Body muted>{intro}</Body> : null}
    {people.length > 1 ? <View accessibilityLabel={words.to} style={styles.people}>
      <Body muted>{words.to}</Body>
      {people.map((row) => <Button key={row.id} label={row.name} variant="secondary" fitWords selected={row.id === person.id} disabled={sending} disabledReason={words.sending} onPress={() => { pickedBefore.current = false; setPicked({ id: row.id, name: row.name }); }} />)}
    </View> : <Body fitWords>{`${words.to}: ${person.name} · ${member ? words.member : words.coordinator}`}</Body>}
    {purpose === 'case_help' && !person.named ? <Body muted>{words.standIn}</Body> : null}
    <Body muted>{member ? words.memberReaders : words.readers}</Body>
    {fixed ? <Body fitWords>{`${words.what}: ${body}`}</Body> : <View ref={field} style={styles.people}>
      <Body muted>{words.edit}</Body>
      <TextInput
        accessibilityLabel={words.edit}
        multiline
        editable={!sending}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={value}
        onChangeText={(next) => { typedBefore.current = false; setDraft(next); setFailure(null); }}
        onFocus={() => keyboardReveal.reveal(field.current)}
        onBlur={() => keyboardReveal.release(field.current)}
        style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
      />
    </View>}
    {failureLine ? <Body accessibilityRole="alert">{failureLine}</Body> : null}
    <Button label={sending ? words.sending : label ? label(person.name) : words.send} busy={sending} fitWords onPress={() => { void send(); }} />
  </Card>;
}

const styles = StyleSheet.create({
  people: { gap: spacing.xs },
  input: { minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: 10, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
});
