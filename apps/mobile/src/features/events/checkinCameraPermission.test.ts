import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import appConfig, { CAMERA_USAGE } from '../../../app.config';
import spanish from '../../lib/nativeUiSpanish.json';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the system
// camera prompt names every button that opens the camera, in English and
// Spanish, and says the check-in code is read on the phone and not saved.
// expo-image-picker and expo-camera both write NSCameraUsageDescription, so
// they carry the same text, and the voice-note microphone reason is kept.
type PluginEntry = string | [string, Record<string, unknown>?];
function pluginOptions(name: string): Record<string, unknown> {
  const entry = (appConfig.plugins as PluginEntry[] | undefined)?.find((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === name);
  expect(entry, name).toBeDefined();
  return (Array.isArray(entry) ? entry[1] : undefined) ?? {};
}

describe('camera reason for the check-in station', () => {
  it('names the document scan and both check-in buttons, and says the code is not saved', () => {
    for (const label of ['Scan document', 'Scan', 'Start station']) expect(CAMERA_USAGE).toContain(label);
    expect(CAMERA_USAGE).toContain('meeting check-in code');
    expect(CAMERA_USAGE).toContain('read on the phone and not saved');
  });

  it('gives both camera plugins the same reason and keeps the voice-note microphone reason', () => {
    const picker = pluginOptions('expo-image-picker');
    const camera = pluginOptions('expo-camera');
    expect(picker.cameraPermission).toBe(CAMERA_USAGE);
    expect(camera.cameraPermission).toBe(CAMERA_USAGE);
    expect(camera.microphonePermission).toBe(picker.microphonePermission);
    expect(camera.recordAudioAndroid).toBe(false);
    expect(camera.barcodeScannerEnabled).toBe(true);
  });

  it('carries the Spanish prompt with the Spanish button names', () => {
    // Only under "ios": Expo writes top-level keys into Android's Spanish
    // strings too, and Android's release lint refuses a key the default
    // strings lack (ExtraTranslation), which fails the store build.
    const locale = JSON.parse(readFileSync(new URL('../../../locales/es.json', import.meta.url), 'utf8')) as { ios?: Record<string, string> };
    expect(Object.keys(locale)).toEqual(['ios']);
    // The config carries the same prompt with the build's own name.
    expect(appConfig.locales).toEqual({ es: { ios: { NSCameraUsageDescription: locale.ios?.NSCameraUsageDescription?.replaceAll('Union Ground', appConfig.name) } } });
    const prompt = locale.ios?.NSCameraUsageDescription ?? '';
    const words = spanish as Record<string, string>;
    for (const label of ['Scan document', 'Scan', 'Start station']) expect(prompt.toLowerCase()).toContain(words[label]!.toLowerCase());
    expect(prompt).toContain('no se guarda');
  });

  it('asks for the camera only once a camera window opens', () => {
    // The desk mounts the camera only after Scan or Start station is pressed,
    // and the camera asks on mount, never at launch.
    const desk = readFileSync(new URL('../LiveLivedInScreens.tsx', import.meta.url), 'utf8');
    expect(desk).not.toMatch(/useCameraPermissions|expo-camera/u);
    expect(desk).toContain('{scanSheetEvent && checkinSurfaceAllowed(scanSheetEvent) ? <CheckinScanSheet');
    // A station already on stays (closed) past the check-in window (#15017).
    expect(desk).toContain('{stationEvent && stewardCanScan(stationEvent) ? <CheckinStation');
  });

  it('keeps the marks, live dot and result card above the Android camera preview', () => {
    // Seen on the Android emulator: inside a clipped, rounded parent the
    // preview covered every sibling, so the window is unclipped there and
    // what sits over the camera is raised.
    const camera = readFileSync(new URL('./CheckinCamera.tsx', import.meta.url), 'utf8');
    expect(camera).toContain("overflow: Platform.OS === 'android' ? 'visible' : 'hidden'");
    expect(camera).toMatch(/above: \{[^}]*zIndex: 2, elevation: 2/u);
    expect(camera).toContain('<View style={styles.above} pointerEvents="box-none">{overlay}</View>');
  });
});
