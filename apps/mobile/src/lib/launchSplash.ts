import * as SplashScreen from 'expo-splash-screen';

// #12779, the App launch area (g6-001, g6-038, g7-039). The native splash used
// to hide on the app's first render. The first route then redirected from the
// index screen and slid in from an empty screen, so a launch showed blank
// cream frames and a push between the splash and the first screen. The splash
// is now held from the start and released once, after the first route has
// drawn and its transition has finished, or by the boot screen, which draws
// the splash's own mark at the splash's size and place. It never stays longer
// than LAUNCH_SPLASH_LIMIT_MS after the app's code starts.

export const LAUNCH_SPLASH_LIMIT_MS = 4000;
// A short fade, played once on hiding (iOS only; Android's system splash
// keeps its own exit).
export const LAUNCH_SPLASH_FADE_MS = 200;
// How long after the release the root Stack keeps changing screens without a
// push, so the first route's own transition finishes as it started.
export const LAUNCH_SETTLE_MS = 1000;

type SplashControls = Pick<typeof SplashScreen, 'preventAutoHideAsync' | 'hideAsync' | 'setOptions'>;

let released = false;

export function holdLaunchSplash(splash: SplashControls = SplashScreen, schedule: (run: () => void, ms: number) => unknown = setTimeout): void {
  released = false;
  try {
    splash.setOptions({ fade: true, duration: LAUNCH_SPLASH_FADE_MS });
  } catch { // swallow-ok: a platform without the option keeps its default exit.
  }
  void splash.preventAutoHideAsync().catch(() => undefined); // swallow-ok: unheld, it hides on the first render, as before.
  schedule(() => { releaseLaunchSplash(splash); }, LAUNCH_SPLASH_LIMIT_MS);
}

/** Hides the splash the first time it is called; later calls do nothing. */
export function releaseLaunchSplash(splash: SplashControls = SplashScreen): boolean {
  if (released) return false;
  released = true;
  void splash.hideAsync().catch(() => undefined); // swallow-ok: a splash already gone has nothing to hide.
  return true;
}
