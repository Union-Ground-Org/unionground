import { useEffect, useEffectEvent, useRef } from 'react';
import { Alert } from 'react-native';

import { onDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { useNativeUi } from '../lib/useNativeUi';

// #16388: says that a refused save was practice, on whatever screen or sheet the
// demo visitor stands. The system's own alert, because an open sheet would cover
// anything the app draws. One at a time.
export function DemoPracticeNotice({ canShow }: { canShow: boolean }) {
  const { t } = useNativeUi();
  const open = useRef(false);
  const say = useEffectEvent(() => {
    if (!canShow || open.current) return;
    open.current = true;
    const closed = () => { open.current = false; };
    Alert.alert(t(PRACTICE_ONLY), undefined, [{ text: t('OK'), onPress: closed }], { onDismiss: closed });
  });
  useEffect(() => onDemoPractice(() => say()), []);
  return null;
}
