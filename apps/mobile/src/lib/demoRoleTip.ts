// The DEMO pill's one-time tip: the
// first time the demo shows its
// labelled pill on this phone, a bubble under it says the pill changes the
// demo view. Opening the role menu (from the pill or the tip) or closing the
// tip spends it for good on this phone. The only state is one marker in the
// phone's secure storage; it is not tied to an account, so the store demo and
// the SAMPLE build share it.
import type { NativeLanguage } from './nativeUiCopy';

export const DEMO_ROLE_TIP_KEY = 'org.unionground.app.demo-role-tip-seen-v1';

export type DemoRoleTipState = 'loading' | 'show' | 'seen';
export type DemoRoleTipStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export function createDemoRoleTipStore(storage: DemoRoleTipStorage) {
  let state: DemoRoleTipState = 'loading';
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: DemoRoleTipState) => {
    if (state === next) return;
    state = next;
    listeners.forEach((listener) => {
      try { listener(); } catch { /* A subscriber cannot change the marker. */ }
    });
  };
  return {
    get: (): DemoRoleTipState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // One read per app run. An unreadable store shows the tip: it is a
    // harmless hint, and closing it still hides it for the rest of the run.
    load(): Promise<void> {
      loading ??= (async () => {
        let next: DemoRoleTipState = 'show';
        try {
          if (await storage.getItem(DEMO_ROLE_TIP_KEY) === 'seen') next = 'seen';
        } catch { /* fall through to show */ }
        if (state === 'loading') publish(next);
      })();
      return loading;
    },
    // Hidden at once; a failed write keeps it hidden for this run only.
    async markSeen(): Promise<void> {
      if (state === 'seen') return;
      publish('seen');
      try { await storage.setItem(DEMO_ROLE_TIP_KEY, 'seen'); } catch { /* held for this run */ }
    },
  };
}

export type DemoRoleTipStore = ReturnType<typeof createDemoRoleTipStore>;

// The tip shows only under the centred, labelled pill, and only while nothing
// else owns the top of the screen: not under an open role menu, not while a
// Home drawer is open, not while Home has scrolled the pill away.
// The bubble is centred and drawn in the band where screens keep a 48pt
// control at each edge of the 16pt side padding (Home's Account, Messages'
// compose). It stops short of both, so its close button never covers one:
// 280pt from a 408pt window up, narrower below.
export function demoRoleTipWidth(input: { windowWidth: number; menuWidth: number; sidePadding: number; edgeControl: number }): number {
  return Math.max(0, Math.min(input.menuWidth, input.windowWidth - 2 * (input.sidePadding + input.edgeControl)));
}

/** The caret's square side; half of it rises above the bubble's top edge. */
export const DEMO_ROLE_TIP_CARET = 12;

// Ledger 1178 (#12667): the bubble starts at the bottom of the
// pill's whole tap band, so neither its sentence nor its close button covers
// any of the pill. Only the caret's upper half (which takes no taps) reaches
// into the band.
export function demoRoleTipTop(pillTop: number, pillBandHeight: number): number {
  return pillTop + pillBandHeight - DEMO_ROLE_TIP_CARET / 2;
}

// Ledger 1178: below these bubble widths the full sentence runs five
// or six lines at the 1.4x text cap and covers Home's first rows, so the tip
// says the short form instead. 240pt is the tip on a 368pt-wide phone.
// Ledger 1180: the Spanish sentence is longer, and on a 375pt phone it still
// ran about five lines, so Spanish takes the short form up to a 400pt phone
// (a 272pt tip).
// #14689 area 1 renamed the role in both sentences ("Grievance coordinator",
// "Coordinador/a de quejas"; 76 and 82 characters). Measured on the iPhone
// simulator at the largest text size, December 18, 2026: English runs five
// lines on a 390pt phone (262pt tip) and four on a 402pt phone (274pt);
// Spanish runs five lines at 274pt and four at 280pt (a 440pt phone). So
// English takes the short form below a 400pt phone and Spanish below a 404pt
// phone; a 375pt phone (247pt) says the short form in both languages.
export const DEMO_ROLE_TIP_SHORT_BELOW: Readonly<Record<NativeLanguage, number>> = { en: 272, es: 276 };
export function demoRoleTipShort(tipWidth: number, language: NativeLanguage): boolean {
  return tipWidth < DEMO_ROLE_TIP_SHORT_BELOW[language];
}

export function demoRoleTipShown(input: {
  state: DemoRoleTipState;
  hasRole: boolean;
  compact: boolean;
  menuOpen: boolean;
  drawerOpen: boolean;
  pillOffScreen: boolean;
}): boolean {
  return input.state === 'show' && input.hasRole && !input.compact && !input.menuOpen && !input.drawerOpen && !input.pillOffScreen;
}
