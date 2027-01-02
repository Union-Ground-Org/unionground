import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { provesNothingSent } from '../lib/provesNothingSent';
import { useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { businessRpcProvenance } from '../services/businessWriters';
// REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001 (CR-014): the native
// half of the reading-screen quick check. A screen calls useNativeContextualPulse
// with its registered context, passes onScroll to its Screen and renders
// <ContextualPulseCard pulse={...} />. Members only. The card's own words follow
// the session language (#10230); the question comes from the server.
import { useCallback, useEffect, useRef } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { Body, Button, Card, Heading } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import {
  isProductPulseContext,
  normalizePulseDecision,
  pulseDecisionEndsSession,
  pulseSettings,
  pulseThresholdMet,
} from '../../../../src/features/engagement/contextualPulse.js';
import { optionLabel, optionValue } from '../../../../src/features/engagement/surveyModel.js';
import {
  evaluateNativePulse,
  loadPulseConfiguration,
  markNativePulseSessionUsed,
  nativePulseSessionUsed,
  respondNativePulse,
} from '../services/contextualPulse';

// PostgREST's own refusal (not a gateway's) that the delivery is no longer
// shown: respond_contextual_pulse raises P0002 'not found' for it.
function checkInClosed(error: unknown): boolean {
  if (!businessRpcProvenance(error)?.postgrestShape) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === 'P0002' && message === 'not found';
}

export type NativePulsePrompt = {
  eventId: string;
  question: string;
  options: unknown[];
};

export type NativeContextualPulse = {
  prompt: NativePulsePrompt | null;
  state: '' | 'saved' | 'dismissed' | 'failed' | 'unconfirmed' | 'closed' | 'closedAfterLost';
  busy: boolean;
  onScrollProgress: (percent: number) => void;
  respond: (value: unknown, dismiss?: boolean) => Promise<void>;
};

// `live` is false in preview mode and wherever the screen is not a member
// reading surface; the hook then never calls the server. A new `scopeKey`
// (another question, another article) restarts the reading clock.
// Tooling ledger 1000: evaluating stores a Pulse event for the account, and
// every demo visitor shares one persona, so a demo visit never evaluates,
// as its RSVPs and steward requests send nothing (#10141, #9827).
export function useNativeContextualPulse(contextKey: string, live: boolean, scopeKey = ''): NativeContextualPulse {
  const { sampleHat } = useApp();
  const asks = live && !sampleHat;
  const writer = useBusinessWriter();
  const [prompt, setPrompt] = useBusinessDraftState<NativePulsePrompt | null>(null);
  const [state, setState] = useBusinessDraftState<NativeContextualPulse['state']>('');
  const [busy, setBusy] = useBusinessState(false);
  const deepest = useRef(0);
  const checkRef = useRef<() => void>(() => undefined);
  const busyRef = useRef(false);
  // The check-in whose answer was lost (#16739): it may be stored already.
  const lostEvent = useRef<string | null>(null);

  useEffect(() => {
    setPrompt(null);
    setState('');
    deepest.current = 0;
    checkRef.current = () => undefined;
    if (!asks || !isProductPulseContext(contextKey) || nativePulseSessionUsed()) return undefined;
    let cancelled = false;
    let asked = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    // Reading time counts only while the app is in the foreground.
    let readMs = 0;
    let resumedAt: number | null = AppState.currentState === 'active' ? Date.now() : null;
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') resumedAt ??= Date.now();
      else if (resumedAt !== null) { readMs += Date.now() - resumedAt; resumedAt = null; }
    });
    const stop = (): void => {
      if (timer) clearInterval(timer);
      timer = null;
      appState.remove();
    };
    const readSeconds = (): number => Math.floor((readMs + (resumedAt === null ? 0 : Date.now() - resumedAt)) / 1000);
    void loadPulseConfiguration().then((configuration) => {
      if (cancelled) return;
      const settings = pulseSettings(configuration);
      if (!settings.enabled) { stop(); return; }
      const check = (): void => {
        if (asked || cancelled) return;
        const dwellSeconds = readSeconds();
        if (!pulseThresholdMet({ dwellSeconds, scrollPercent: deepest.current }, settings)) return;
        asked = true;
        stop();
        void evaluateNativePulse(writer, contextKey, dwellSeconds, deepest.current).then(async (value) => {
          if (await checkBusinessContinuation(writer, () => !cancelled) === 'changed') return;
          const decision = normalizePulseDecision(value);
          if (pulseDecisionEndsSession(decision)) markNativePulseSessionUsed();
          if (!cancelled && decision.eligible && decision.prompt) {
            setPrompt({ eventId: decision.prompt.eventId, question: decision.prompt.question, options: decision.prompt.options });
          }
        }).catch((): void => undefined);
      };
      checkRef.current = check;
      timer = setInterval(check, 1000);
    }).catch((): void => { stop(); });
    return () => {
      cancelled = true;
      checkRef.current = () => undefined;
      stop();
    };
  }, [asks, contextKey, scopeKey, setPrompt, setState, writer]);

  const onScrollProgress = useCallback((percent: number) => {
    if (percent > deepest.current) {
      deepest.current = percent;
      checkRef.current();
    }
  }, []);

  const respond = useCallback(async (value: unknown, dismiss = false) => {
    if (!prompt || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setState('');
    try {
      await respondNativePulse(writer, prompt.eventId, value, dismiss);
      setPrompt(null);
      setState(dismiss ? 'dismissed' : 'saved');
    } catch (error) {
      // #12168: the server completes a check-in once. Its refusal that the
      // check-in is gone (answered or dismissed elsewhere, deleted, or in
      // another organization; ledger 1089 says so without guessing which)
      // closes the card; a retry could never succeed. Any other failure keeps the card so
      // a failed write never looks like success.
      if (isDemoPractice(error)) {
        // #16388: the app has said that it was practice; the card has done its work.
        setPrompt(null);
        setState(dismiss ? 'dismissed' : '');
      } else if (checkInClosed(error)) {
        setPrompt(null);
        // Never which choice: no read can show it.
        setState(lostEvent.current === prompt.eventId ? 'closedAfterLost' : 'closed');
      } else if (provesNothingSent(error)) setState('failed');
      else {
        lostEvent.current = prompt.eventId;
        setState('unconfirmed');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [prompt, writer, setBusy, setState, setPrompt]);

  return { prompt, state, busy, onScrollProgress, respond };
}

export function ContextualPulseCard({ pulse }: { pulse: NativeContextualPulse }) {
  const { t } = useNativeUi();
  if (pulse.prompt) {
    const { prompt } = pulse;
    return (
      <Card>
        <Body muted>{t('Quick check-in')}</Body>
        <Heading level={3}>{prompt.question}</Heading>
        <View style={styles.options}>
          {prompt.options.map((option) => (
            <Button
              key={String(optionValue(option))}
              label={String(optionLabel(option))}
              variant="secondary"
              disabled={pulse.busy} disabledReason={t('Wait for the current action to finish.')}
              onPress={() => { void pulse.respond(optionValue(option)); }}
            />
          ))}
        </View>
        <Button label={t('Not now')} variant="secondary" disabled={pulse.busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void pulse.respond(null, true); }} />
        {pulse.state === 'failed' ? <Body accessibilityRole="alert">{t('Your answer could not be saved. Try again.')}</Body> : null}
        {pulse.state === 'unconfirmed' ? <Body accessibilityRole="alert">{t('We could not confirm that your choice was saved. You can choose again: it never counts twice.')}</Body> : null}
      </Card>
    );
  }
  if (pulse.state === 'closed') {
    return <Body muted accessibilityRole="text">{t('This quick check is no longer open.')}</Body>;
  }
  if (pulse.state === 'closedAfterLost') {
    return <Body muted accessibilityRole="text">{t('This quick check is no longer open. Your earlier choice may have been saved.')}</Body>;
  }
  if (pulse.state === 'saved' || pulse.state === 'dismissed') {
    return <Body muted accessibilityRole="text">{pulse.state === 'saved' ? t('Thanks. Your answer was saved.') : t('Quick check dismissed.')}</Body>;
  }
  return null;
}

const styles = StyleSheet.create({
  options: { gap: 8 },
});
