import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import type { PulseCard } from '../lib/pulseCatalog';
import { localizePulseHistoryCard, PULSE_HISTORY_LIMIT, PULSE_HISTORY_STEP } from '../lib/pulseHistory';
import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import { loadPulseHistory } from '../services/pulseHistory';
import { useApp } from '../state/AppProvider';

const NO_CARDS: PulseCard[] = [];

// Weekly trend cards for the current hat. A failed read is reported as such,
// never as an empty or zero history; the preview workspace reads nothing.
export function usePulseHistory(hat: string, attempt: number, enabled = true) {
  const { mode, session, sessionRestricted } = useApp();
  const { language } = useNativeUi();
  const [weeks, setWeeks] = useState(PULSE_HISTORY_STEP);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const base = `${attempt}:${retryAttempt}`;
  const request = `${base}:${weeks}`;
  // #13699: while Load older weeks reads a longer window, the cards already
  // shown stay, so the card that holds the button (and its busy state) does
  // not vanish mid-load. Only that explicit step keeps them (tooling ledger
  // 1500 (b)): a return to the screen, a refresh, a retry, a failed read, a
  // sign-out or a restricted session reads with nothing kept. `started` marks
  // that the longer read has begun, so a later re-read of that same window
  // (the screen focused again) keeps nothing.
  const [kept, setKept] = useState<{ request: string; cards: PulseCard[]; started: boolean } | null>(null);
  const [state, setState] = useState<{ request: string; cards: PulseCard[]; failed: boolean; busy: boolean; canLoadOlder: boolean }>(
    { request, cards: [], failed: false, busy: false, canLoadOlder: false },
  );
  useFocusEffect(useCallback(() => {
    if (!enabled || mode !== 'authenticated' || !session || sessionRestricted) {
      setKept(null);
      setState({ request, cards: [], failed: false, busy: false, canLoadOlder: false });
      return;
    }
    setKept((prior) => prior && prior.request === request && !prior.started ? { ...prior, started: true } : null);
    setState((prior) => ({ request, cards: [], failed: false, busy: true, canLoadOlder: prior.canLoadOlder }));
    const read = new AbortController();
    let current = true;
    void withReadDeadline(loadPulseHistory(session, hat, weeks, read.signal))
      .then((next) => {
        if (!current) return;
        setKept(null);
        setState({ ...next, request, failed: false, busy: false });
      })
      .catch((error: unknown) => {
        if (error instanceof ReadDeadlineError) read.abort();
        if (!current) return;
        setKept(null);
        setState({ request, cards: [], failed: true, busy: false, canLoadOlder: false });
      });
    return () => { current = false; read.abort(); };
  }, [enabled, mode, session, sessionRestricted, hat, request, weeks]));
  const settled = state.request === request ? state.cards : NO_CARDS;
  const source = kept && kept.request === request && (state.request !== request || state.busy) ? kept.cards : settled;
  const canLoadOlder = state.canLoadOlder;
  const cards = useMemo(() => {
    const shown = language === 'en' ? source : source.map((card) => localizePulseHistoryCard(card, language));
    // Tooling ledger 1500 (a): a history card whose recent weeks are all
    // withheld or pending has no rows, and a customised Pulse would drop it,
    // leaving Load older weeks no card to sit in. While older weeks can be
    // loaded it stays, drawn with its message only.
    return canLoadOlder ? shown.map((card) => card.rows.length ? card : { ...card, open: true }) : shown;
  }, [source, language, canLoadOlder]);
  return {
    cards,
    failed: state.request === request && state.failed,
    busy: state.request !== request || state.busy,
    canLoadOlder,
    loadOlder: () => {
      const next = Math.min(weeks + PULSE_HISTORY_STEP, PULSE_HISTORY_LIMIT);
      if (next === weeks) return;
      setKept({ request: `${base}:${next}`, cards: settled, started: false });
      setWeeks(next);
    },
    retry: () => setRetryAttempt((value) => value + 1),
  };
}
