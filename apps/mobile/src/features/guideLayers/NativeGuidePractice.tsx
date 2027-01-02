import { useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Body, Button } from '../../components/ui';
import { useNativeUi } from '../../lib/useNativeUi';
import { spacing } from '../../theme/tokens';
import { GUIDE_COPY_EN, GUIDE_PRACTICE_COPY_ES } from './guideCopy';

const practiceCopy = {
  en: {
    launch: 'Practice in demo',
    exit: 'Exit practice',
    notice: 'This is a demo exercise. Your choices stay here.',
    staff: 'Which action is appropriate for this role?',
    member: 'Which action belongs in this guide?',
    gettingStarted: 'Where can you learn about your rights at work?',
    complete: 'Practice complete. Nothing was sent or saved.',
    retry: 'Try another choice. Nothing was sent or saved.',
    choices: {
      'guideEngine.fg.member.neverSignIn': 'Share your sign-in with a coworker.',
      'guideEngine.fg.member.neverVote': 'Tell someone how you voted.',
    },
  },
  es: {
    launch: 'Practicar en la demo',
    exit: 'Salir de la práctica',
    notice: 'Este es un ejercicio de demostración. Tus decisiones quedan aquí.',
    staff: '¿Qué acción corresponde a este rol?',
    member: '¿Qué acción corresponde a esta guía?',
    gettingStarted: '¿Dónde puedes aprender sobre tus derechos en el trabajo?',
    complete: 'Práctica completada. No se envió ni se guardó nada.',
    retry: 'Prueba con otra opción. No se envió ni se guardó nada.',
    choices: {
      'guideEngine.fg.member.neverSignIn': 'Compartir tus datos de acceso con un compañero de trabajo.',
    },
  },
};

/** A demo guide exercise takes app-owned copy keys only. Answers live in this view. */
export function NativeGuidePractice({ kind, allowed, disallowed }: { kind: 'staff' | 'member' | 'gettingStarted'; allowed: string; disallowed: string }) {
  const { language } = useNativeUi();
  const copy = practiceCopy[language];
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<boolean | null>(null);
  const lines = language === 'es' ? GUIDE_PRACTICE_COPY_ES : GUIDE_COPY_EN;
  const choices: Readonly<Record<string, string>> = copy.choices;
  const correct = lines[allowed];
  const incorrect = choices[disallowed] ?? lines[disallowed];
  if (!correct || !incorrect) return null;

  function answer(accepted: boolean) {
    const message = accepted ? copy.complete : copy.retry;
    setResult(accepted);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility?.(message);
  }

  return <View style={{ gap: spacing.sm }}>
    <Button fitWords variant="secondary" label={open ? copy.exit : copy.launch} onPress={() => {
      setOpen(!open);
      setResult(null);
    }} />
    {open ? <>
      <Body fitWords>{copy.notice}</Body>
      <Body fitWords>{copy[kind]}</Body>
      <Button fitWords variant="secondary" label={incorrect} onPress={() => answer(false)} />
      <Button fitWords variant="secondary" label={correct} onPress={() => answer(true)} />
      <View accessibilityLiveRegion="polite">{result === null ? null : <Body fitWords>{result ? copy.complete : copy.retry}</Body>}</View>
    </> : null}
  </View>;
}
