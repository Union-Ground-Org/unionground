import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Animated, Linking, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';
import { Button } from '../../components/ui';
import { scannedCheckinToken } from '../../lib/eventCheckinCode';
import { useReduceMotion } from '../../lib/reduceMotion';
import { useTheme } from '../../theme/ThemeProvider';
import { typography } from '../../theme/tokens';
import { useNativeUi } from '../../lib/useNativeUi';
import { takeCameraAsk } from './checkinSurface';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the camera
// window shared by the events desk's Scan and the check-in station. It mounts
// only after someone presses Scan or starts a station, so the phone asks for
// the camera then and never before; the reason is shown here in the app's
// language as well as in the system prompt (app.config.ts, ios locales).
// A refused or missing camera says so, and the typed field beside it keeps
// working. Codes are read on the phone: nothing the camera sees is stored or
// sent except a whole seven-character check-in code.

// A code still held up to the camera is read again many times a second. The
// same code is sent again only after it has been out of view this long, as on
// the website (src/components/CameraCheckinScanner.jsx), so a refused code is
// not resent in a loop.
export const SAME_CODE_HOLD_MS = 4000;

export const CAMERA_REASON = 'The camera reads the worker’s check-in code. Nothing it sees is saved.';
export const CAMERA_REFUSED = 'Camera access is off for Union Ground. Turn it on in Settings, or type the code below.';
export const CAMERA_UNAVAILABLE = 'The camera could not start on this phone. Type the code below.';

type Props = {
  // Reading pauses while the host handles a code or is busy.
  scanning: boolean;
  onCode: (token: string) => void;
  // Codes whose save did not get through. Each is released from the hold
  // once another code is sent, so reading it again retries it (#15053).
  failedCodes?: ReadonlySet<string>;
  // Drawn over the camera window (the station's result card).
  overlay?: React.ReactNode;
  testID?: string;
};

export function CheckinCamera({ scanning, onCode, failedCodes, overlay = null, testID }: Props) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const seen = useRef(new Map<string, { at: number; sent: boolean }>());
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  // Ask once, on the press that opened this window, when the phone has not
  // been asked yet in this app run. The prompt backgrounds the app and the
  // resume re-check remounts this window (checkinSurface.ts), so a remount
  // never asks again by itself: after a refusal it shows Allow the camera.
  useEffect(() => {
    if (!permission || permission.granted || !permission.canAskAgain) return;
    if (takeCameraAsk()) void requestPermission();
  }, [permission, requestPermission]);

  // Every read refreshes when its code was last seen, even while reading is
  // paused (a save in flight, the green card), so a code still held up when
  // the card clears is not sent again and refused as used. Each
  // code keeps its own last sight, so a code just sent stays held back while
  // it is seen within the hold even when another code was read in between;
  // a code never sent goes as soon as reading resumes.
  function read(result: BarcodeScanningResult) {
    const token = scannedCheckinToken(result.data);
    if (!token) return;
    const now = Date.now();
    const codes = seen.current;
    for (const [code, sight] of codes) if (now - sight.at >= SAME_CODE_HOLD_MS) codes.delete(code);
    const held = codes.get(token)?.sent === true;
    codes.set(token, { at: now, sent: held });
    if (!scanning || held) return;
    codes.set(token, { at: now, sent: true });
    // A failed code alone in view stays held, so it is not resent in a loop;
    // once a code that has not failed goes, the failed ones are released for
    // one more try (#15053). A failed code's own resend releases nothing, so
    // two failing codes in view never resend each other without end.
    if (failedCodes && !failedCodes.has(token)) {
      for (const [code, sight] of codes) if (code !== token && failedCodes.has(code)) codes.set(code, { ...sight, sent: false });
    }
    onCodeRef.current(token);
  }

  const messageStyle = [styles.message, { backgroundColor: theme.card, borderColor: theme.line }];
  const messageText = [styles.messageText, { color: theme.foreground }];
  if (!permission) {
    return <View style={messageStyle} testID={testID}><Text style={messageText}>{t(CAMERA_REASON)}</Text></View>;
  }
  if (!permission.granted) {
    return (
      <View style={messageStyle} testID={testID} accessibilityLiveRegion="polite">
        <Text style={messageText}>{permission.canAskAgain ? t(CAMERA_REASON) : t(CAMERA_REFUSED)}</Text>
        {permission.canAskAgain
          ? <Button label={t('Allow the camera')} onPress={() => { void requestPermission(); }} />
          : <Button variant="secondary" label={t('Open Settings')} onPress={() => { void Linking.openSettings(); }} />}
      </View>
    );
  }
  if (failed) {
    return <View style={messageStyle} testID={testID} accessibilityLiveRegion="polite"><Text style={messageText}>{t(CAMERA_UNAVAILABLE)}</Text></View>;
  }
  return (
    <View style={[styles.window, { backgroundColor: theme.foreground }]} testID={testID} accessibilityLabel={t('Camera window for check-in codes')}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={read}
        onMountError={() => setFailed(true)}
      />
      <CornerMarks color={theme.card} />
      <LiveDot />
      {overlay ? <View style={styles.above} pointerEvents="box-none">{overlay}</View> : null}
    </View>
  );
}

// Still corner marks frame where the code goes.
function CornerMarks({ color }: { color: string }) {
  return (
    <View pointerEvents="none" style={styles.above} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={[styles.corner, styles.topLeft, { borderColor: color }]} />
      <View style={[styles.corner, styles.topRight, { borderColor: color }]} />
      <View style={[styles.corner, styles.bottomLeft, { borderColor: color }]} />
      <View style={[styles.corner, styles.bottomRight, { borderColor: color }]} />
    </View>
  );
}

// The pulsing live dot says the camera is reading; it holds still when the
// phone asks for reduced motion.
function LiveDot() {
  const { t } = useNativeUi();
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduceMotion) {
      pulse.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.35, duration: 700, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);
  return (
    <View style={[styles.live, { backgroundColor: theme.foreground }]} accessible accessibilityLabel={t('Camera is reading')}>
      <Animated.View style={[styles.liveDot, { backgroundColor: theme.accent, opacity: pulse }]} />
      <Text style={[styles.liveText, { color: theme.card }]} maxFontSizeMultiplier={1.3}>{t('Live')}</Text>
    </View>
  );
}

const MARK = 28;
const styles = StyleSheet.create({
  // Android draws the camera preview over siblings inside a clipped,
  // rounded parent, which hid the marks, the live dot and the result card on
  // the emulator; there the window is not clipped and what sits over the
  // camera is raised (zIndex and elevation) above the preview.
  window: { width: '100%', aspectRatio: 1, borderRadius: 18, overflow: Platform.OS === 'android' ? 'visible' : 'hidden' },
  above: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 2, elevation: 2 },
  message: { width: '100%', minHeight: 160, borderRadius: 18, padding: 20, gap: 12, justifyContent: 'center', borderWidth: 1 },
  messageText: { ...typography.body, fontSize: 16, lineHeight: 22 },
  corner: { position: 'absolute', width: MARK, height: MARK },
  topLeft: { top: 18, left: 18, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 8 },
  topRight: { top: 18, right: 18, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 8 },
  bottomLeft: { bottom: 18, left: 18, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 8 },
  bottomRight: { bottom: 18, right: 18, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 8 },
  live: { position: 'absolute', zIndex: 3, elevation: 3, top: 12, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  liveDot: { width: 10, height: 10, borderRadius: 5 },
  liveText: { ...typography.control, fontSize: 13 },
});
