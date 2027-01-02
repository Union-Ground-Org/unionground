import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Modal } from '../../components/AdaptiveModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../components/Text';
import { Button } from '../../components/ui';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import { checkinCodeComplete, checkinEarlierTime, checkinFirstName, typedCheckinCode } from '../../lib/eventCheckinCode';
import type { NativeLanguage } from '../../lib/nativeUiCopy';
import { useReduceMotion } from '../../lib/reduceMotion';
import { useNativeUi } from '../../lib/useNativeUi';
import { haptics } from '../../services/haptics';
import { scanCheckinRefusalCopy, type MobileEventScanResult } from '../../services/livedIn';
import { useTheme } from '../../theme/ThemeProvider';
import { typography } from '../../theme/tokens';
import { CheckinCamera } from './CheckinCamera';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): a light
// paper station with a white card and a framed
// camera window; after each check-in the member's first name fills the
// camera window in a green card for 3 seconds, a tap clears it early;
// one vibration for a check-in, two for a refused code, no sound; "already
// checked in" names the original time in the event's own time zone with its
// label; still corner marks and the pulsing live dot; a quiet Leave,
// then Stay or Leave; no count on the station. Nothing else is
// reachable while it is on: it covers the whole screen, Android's back asks to
// leave, and it shows no list, other members' data, tabs or +. The screen stays
// awake. A failed save keeps the code and a retry; nothing is queued or stored.
export const STATION_RESULT_MS = 3000;

export const STATION_PROMPT = 'Hold your check-in code up to the camera, or type it below.';
export const STATION_UNSAVED = 'This check-in did not save. Check the connection, then try again. Nothing is kept on this phone.';
// A retry of a code whose first save seemed to fail, refused as used: the
// first save most likely went through before its answer was lost.
export const STATION_RETRY_USED = 'That code is already used, most likely by the check-in that seemed not to save. The worker is probably checked in.';
// The check-in window closed (or the event was cancelled) while the station
// was on: it stays covering the desk, reads no more codes and still asks
// before leaving (#15017).
export const STATION_CLOSED = 'Check-in for this meeting has closed. Leave the station to go back to the meetings desk.';
// An unsaved check-in on the closed station: no retry is offered there, so the
// line does not ask for one (#15053).
export const STATION_UNSAVED_CLOSED = 'This check-in did not save, and it cannot be tried again here now that check-in has closed. Nothing is kept on this phone.';

type Card = { kind: 'checked' | 'already'; name: string; time: string | null };
type Problem = { kind: 'refused' | 'unsaved'; text: string; code: string };

// The server's refusal reasons (scan_event_checkin's detail); any other
// failure is a save that did not get through.
const REFUSAL_DETAILS = new Set(['checkin_not_offered', 'scan_not_steward', 'scan_code_missing', 'scan_code_invalid',
  'scan_code_used', 'scan_code_expired', 'scan_code_self', 'scan_event_cancelled']);
export function refusedScan(error: unknown): boolean {
  const details = typeof error === 'object' && error !== null ? (error as { details?: unknown }).details : null;
  return typeof details === 'string' && REFUSAL_DETAILS.has(details.trim());
}

type Props = {
  eventTitle: string;
  language: NativeLanguage;
  scan: (token: string) => Promise<MobileEventScanResult>;
  onLeave: () => void;
  // False when the station comes back after the resume re-check rather than
  // from a press: it appears at once, so the desk never shows behind a
  // slide.
  animated?: boolean;
  // True once the event no longer takes check-ins.
  closed?: boolean;
};

export function CheckinStation({ eventTitle, language, scan, onLeave, animated = true, closed = false }: Props) {
  useKeepAwake();
  const { t, catalogLabel } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [guide, setGuide] = useState(false);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Codes whose save did not get through and have not been retried yet.
  const [unsaved] = useState(() => new Set<string>());
  const mounted = useRef(true);
  // Spoken on both platforms through the app's one announcement queue, so the
  // card and the notice carry no live region (it would repeat on Android).
  const announce = useAccessibilityAnnouncementQueue('event-checkin-station');

  useEffect(() => () => {
    mounted.current = false;
    if (clearTimer.current) clearTimeout(clearTimer.current);
  }, []);

  // The closed line is spoken once. A save still in flight as the window
  // closes speaks its own answer first, joined with the closed line, since a
  // second line from this station would cancel the first before it is read
  // (announce.ts); otherwise the line waits for that answer.
  const closedRef = useRef(closed);
  closedRef.current = closed;
  const closedSpoken = useRef(false);
  useEffect(() => {
    if (!closed || busy || closedSpoken.current) return;
    closedSpoken.current = true;
    announce(t(STATION_CLOSED));
  }, [closed, busy, announce, t]);
  function speak(line: string) {
    if (!closedRef.current) { announce(line); return; }
    closedSpoken.current = true;
    announce(`${line} ${t(STATION_CLOSED)}`);
  }

  function clearCard() {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = null;
    setCard(null);
  }

  async function submit(token: string, retry = false) {
    if (busy || card) return;
    // Any send of the code whose save seemed to fail (Check in, Return or a
    // camera re-read, not only Try again) counts as its retry.
    // The camera can resend a failed code after another code was sent (#15053),
    // by which time its problem is gone, so the failed codes are kept here too.
    const resend = (problem?.kind === 'unsaved' && problem.code === token) || unsaved.has(token);
    setBusy(true);
    setProblem(null);
    try {
      const result = await scan(token);
      if (!mounted.current) return;
      unsaved.delete(token);
      const name = checkinFirstName(result.memberName) || t('This worker');
      const time = result.alreadyCheckedIn
        ? checkinEarlierTime(result.checkedInAt, result.timeZone, language) ?? t('an earlier time')
        : null;
      setCard({ kind: result.alreadyCheckedIn ? 'already' : 'checked', name, time });
      setCode('');
      void haptics.success();
      // The card shows the first name; it is not called out in the room.
      const member = t('This worker');
      speak(result.alreadyCheckedIn ? t('{name}, already checked in at {time}', { name: member, time: time ?? '' }) : t('{name}, checked in', { name: member }));
      if (clearTimer.current) clearTimeout(clearTimer.current);
      clearTimer.current = setTimeout(() => { if (mounted.current) setCard(null); }, STATION_RESULT_MS);
    } catch (error) {
      if (!mounted.current) return;
      if (refusedScan(error)) {
        const retriedUsed = (retry || resend) && String((error as { details?: unknown }).details).trim() === 'scan_code_used';
        const text = retriedUsed ? t(STATION_RETRY_USED) : catalogLabel(scanCheckinRefusalCopy(error));
        unsaved.delete(token);
        setProblem({ kind: 'refused', text, code: token });
        void haptics.warning().then(() => new Promise((done) => setTimeout(done, 180))).then(() => (mounted.current ? haptics.warning() : undefined));
        speak(text);
      } else {
        unsaved.add(token);
        setProblem({ kind: 'unsaved', text: t(STATION_UNSAVED), code: token });
        setCode(token);
        // On the closed station the unsaved line already says check-in has
        // closed, and it stands for the closed line there.
        if (closedRef.current) { closedSpoken.current = true; announce(t(STATION_UNSAVED_CLOSED)); } else speak(t(STATION_UNSAVED));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const typedReady = checkinCodeComplete(code);
  const pageStyle = { backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right };

  return (
    <Modal visible animationType={reduceMotion || !animated ? 'none' : 'slide'} presentationStyle="fullScreen" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setConfirmLeave(true)}>
      <View style={[styles.page, pageStyle]} accessibilityViewIsModal>
        {confirmLeave ? (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]} accessibilityRole="alert">
            <Text style={[styles.title, { color: theme.foreground }]}>{t('Leave the station?')}</Text>
            <Text style={[styles.body, { color: theme.mutedForeground }]}>{t('The meetings desk, with names and other screens, will show on this phone again.')}</Text>
            <View style={styles.row}>
              <Button label={t('Stay at the station')} onPress={() => setConfirmLeave(false)} />
              <Button variant="secondary" label={t('Leave the station')} onPress={onLeave} />
            </View>
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]}>
              <Text style={[styles.eyebrow, { color: theme.mutedForeground }]}>{t('Check-in station')}</Text>
              <Text style={[styles.title, { color: theme.foreground }]} accessibilityRole="header">{eventTitle}</Text>
              {closed ? <>
                <Text style={[styles.body, { color: theme.foreground }]}>{t(STATION_CLOSED)}</Text>
                {/* A save in flight as the window closed still shows its answer. */}
                {card ? (
                  <View style={[styles.closedResult, { backgroundColor: theme.statusOk }]}>
                    <Text style={[styles.resultLine, { color: theme.primaryForeground }]}>{card.name}</Text>
                    <Text style={[styles.resultLine, { color: theme.primaryForeground }]}>
                      {card.kind === 'checked' ? t('Checked in') : t('Already checked in at {time}', { time: card.time ?? '' })}
                    </Text>
                  </View>
                ) : null}
                {problem ? (
                  <View style={[styles.problem, { backgroundColor: theme.statusDangerSoft, borderColor: theme.statusDanger }]}>
                    <Text style={[styles.body, { color: theme.foreground }]}>{problem.kind === 'unsaved' ? t(STATION_UNSAVED_CLOSED) : problem.text}</Text>
                  </View>
                ) : null}
              </> : <>
                <Text style={[styles.body, { color: theme.foreground }]}>{t(STATION_PROMPT)}</Text>
                {problem ? (
                  <View style={[styles.problem, { backgroundColor: theme.statusDangerSoft, borderColor: theme.statusDanger }]}>
                    <Text style={[styles.body, { color: theme.foreground }]}>{problem.text}</Text>
                    {problem.kind === 'unsaved'
                      ? <Button label={t('Try again')} busy={busy} onPress={() => { void submit(problem.code, true); }} />
                      : null}
                  </View>
                ) : null}
                <CheckinCamera
                  scanning={!busy && !card && !confirmLeave}
                  failedCodes={unsaved}
                  onCode={(token) => { void submit(token); }}
                  overlay={card ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t('Clear and scan the next code')} onPress={clearCard}
                      style={[styles.result, { backgroundColor: theme.statusOk }]}>
                      <Text style={[styles.resultName, { color: theme.primaryForeground }]} numberOfLines={2} adjustsFontSizeToFit>{card.name}</Text>
                      <Text style={[styles.resultLine, { color: theme.primaryForeground }]}>
                        {card.kind === 'checked' ? t('Checked in') : t('Already checked in at {time}', { time: card.time ?? '' })}
                      </Text>
                    </Pressable>
                  ) : null}
                />
                <View style={styles.row}>
                  <TextInput
                    accessibilityLabel={t('Worker check-in code')}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={7}
                    value={code}
                    onChangeText={(value) => setCode(typedCheckinCode(value))}
                    // The keyboard can cover Check in on a phone: Return sends a
                    // whole code too.
                    returnKeyType="go"
                    enablesReturnKeyAutomatically
                    onSubmitEditing={() => { if (typedReady && card === null) void submit(code); }}
                    placeholder={t('7-character code')}
                    placeholderTextColor={theme.quietForeground}
                    keyboardAppearance={theme.appearance}
                    // At the largest text the spaced placeholder was cut off: the
                    // spacing is only for a typed code, and the field grows to 1.5x.
                    maxFontSizeMultiplier={1.5}
                    style={[styles.input, { letterSpacing: code ? 2 : 0, color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
                  />
                  <Button label={t('Check in')} busy={busy} disabled={!typedReady || card !== null}
                    disabledReason={card !== null ? t('Wait for the last check-in to clear.') : t('Type the 7-character code first.')}
                    onPress={() => { void submit(code); }} />
                </View>
              </>}
            </View>
            <View style={styles.footer}>
              <Button variant="quiet" label={guide ? t('Hide how to lock this phone') : t('How to lock this phone to the station')} onPress={() => setGuide((open) => !open)} expanded={guide} />
              {guide ? (
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]}>
                  <Text style={[styles.subtitle, { color: theme.foreground }]}>{t('iPhone: Guided Access')}</Text>
                  <Text style={[styles.body, { color: theme.foreground }]}>{t('Turn on Guided Access in Settings, Accessibility. Then, on this screen, press the side button three times and tap Start. Press it three times again and enter the passcode to end it.')}</Text>
                  <Text style={[styles.subtitle, { color: theme.foreground }]}>{t('Android: screen pinning')}</Text>
                  <Text style={[styles.body, { color: theme.foreground }]}>{t('Turn on App pinning in Settings, Security. Then open Recent apps, tap the Union Ground icon and choose Pin. To unpin, hold Back and Recent apps.')}</Text>
                </View>
              ) : null}
              <Button variant="quiet" label={t('Leave the station')} onPress={() => setConfirmLeave(true)} />
            </View>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  scroll: { padding: 16, gap: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 20, gap: 14 },
  eyebrow: { ...typography.control, fontSize: 14 },
  title: { ...typography.heading, fontSize: 24 },
  subtitle: { ...typography.controlStrong, fontSize: 18 },
  body: { ...typography.body, fontSize: 16, lineHeight: 22 },
  problem: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  input: { ...typography.bodyMedium, flexGrow: 1, minWidth: 160, minHeight: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontSize: 20 },
  footer: { gap: 12, alignItems: 'stretch' },
  closedResult: { borderRadius: 14, padding: 14, gap: 4 },
  result: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 8 },
  resultName: { ...typography.name, fontSize: 40, textAlign: 'center' },
  resultLine: { ...typography.control, fontSize: 20, textAlign: 'center' },
});
