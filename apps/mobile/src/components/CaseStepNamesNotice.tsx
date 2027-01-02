import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Button, Notice } from './ui';
import { spacing } from '../theme/tokens';
import type { MemberCase } from '../models/member';

// #16739: a row falls back to "Step name unavailable" when the names of an
// issue's steps were not read. This says why once and asks again.
const COPY = {
  en: { body: 'Issue step names could not be loaded.', retry: 'Try again' },
  es: { body: 'No se pudieron cargar los nombres de los pasos de tus asuntos.', retry: 'Intentar de nuevo' },
} as const;

export function CaseStepNamesNotice({ cases, language, onRetry, busy = false }: {
  cases: readonly MemberCase[]; language: string; onRetry: () => Promise<unknown>; busy?: boolean;
}) {
  const copy = COPY[language === 'es' ? 'es' : 'en'];
  const running = useRef(false);
  const [retrying, setRetrying] = useState(false);
  if (!cases.some((item) => item.stepNameUnavailable)) return null;
  // Try again is held, and reads as working, until the reread it started
  // answers: a second press starts nothing, so no older read can land last.
  const retry = () => {
    if (running.current || busy) return;
    running.current = true;
    setRetrying(true);
    const release = () => { running.current = false; setRetrying(false); };
    void Promise.resolve(onRetry()).then(release, release);
  };
  return <View style={{ gap: spacing.sm }}>
    <Notice>{copy.body}</Notice>
    <Button label={copy.retry} variant="secondary" busy={busy || retrying} onPress={retry} />
  </View>;
}
