import type { AppFeedbackDetails } from '../services/appFeedback';
import { nativeAppVersion, nativePlatform } from '../services/troubleshootingCapture';
import type { PlusTab } from './plusChooser';
import type { NativeLanguage, NativeUiKey } from './nativeUiCopy';

// #13905 area 2: what goes with the words, shown on the form before sending.
// The screen is the tab the form was opened from, in the same English words
// on every phone so the developers' list reads one way.
export const APP_FEEDBACK_SCREENS = { home: 'Home', work: 'My work', campaign: 'Campaign' } as const satisfies Record<PlusTab, NativeUiKey>;

type DeviceFacts = { modelName?: string | null; osName?: string | null; osVersion?: string | null };

function fact(value: unknown, max: number): string | null {
  // Cut by characters as the server counts them, never inside one (#14957).
  return typeof value === 'string' && value.trim() !== '' ? Array.from(value.trim()).slice(0, max).join('') : null;
}

export function appFeedbackDetails(
  tab: PlusTab,
  language: NativeLanguage,
  load: () => DeviceFacts = () => require('expo-device') as DeviceFacts,
): AppFeedbackDetails {
  const platform = nativePlatform();
  let device: DeviceFacts = {};
  try { device = load() ?? {}; } catch { // swallow-ok: without the device module the form says "iPhone" or "Android phone"
    device = {};
  }
  const system = [fact(device.osName, 60) ?? (platform === 'ios' ? 'iOS' : 'Android'), fact(device.osVersion, 60)].filter(Boolean).join(' ');
  return {
    screen: APP_FEEDBACK_SCREENS[tab] as string,
    platform,
    appVersion: nativeAppVersion(),
    device: fact(device.modelName, 160) ?? (platform === 'ios' ? 'iPhone' : 'Android phone'),
    system,
    language: language === 'es' ? 'es' : 'en',
  };
}
