import { useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import { captureLockedTaskRemoval } from '../lib/taskDocumentHandoff';
import { useNativeUi } from '../lib/useNativeUi';
import { deviceCanConfirmOwner } from '../services/biometrics';
import { Body, Button } from './ui';

// Native alerts wait behind the lock. Confirm here without showing the task,
// file name or contents, and keep the actual sign-out a separate action.
export function LockedTaskSelection({ identity, captureCurrent, children }: PropsWithChildren<{
  identity: string; captureCurrent: () => () => boolean;
}>) {
  const { t } = useNativeUi();
  const [offer, setOffer] = useState<(() => Promise<boolean>) | null>(null);
  const [step, setStep] = useState<'idle' | 'confirm' | 'removing' | 'failed' | 'removed'>('idle');
  const busy = useRef(false);

  useLayoutEffect(() => {
    let mounted = true;
    const ownsLogin = captureCurrent();
    const current = () => mounted && ownsLogin();
    const remove = captureLockedTaskRemoval(identity);
    if (remove) {
      void deviceCanConfirmOwner().then(available => {
        if (available === false && current()) setOffer(() => async () => {
          if (!current() || await deviceCanConfirmOwner() !== false) return false;
          return remove(current);
        });
      }).catch(() => { /* An unreadable device state is not permission to discard. */ });
    }
    return () => { mounted = false; };
  }, [identity, captureCurrent]);

  async function confirm() {
    if (!offer || busy.current) return;
    busy.current = true;
    setStep('removing');
    try {
      if (await offer()) setStep('removed');
      else setOffer(null);
    } catch {
      setStep('failed');
    } finally {
      busy.current = false;
    }
  }

  if (step === 'removed') return <Body accessibilityRole="alert">{t('File removed')}</Body>;
  if (!offer) return <>{children}</>;
  return <>
    {children}
    {step === 'idle' ? (
      <Button variant="destructive" label={t('Discard selection')} onPress={() => setStep('confirm')} />
    ) : <>
      <Body accessibilityRole="alert">{t(step === 'failed' ? 'The file was not removed. Nothing changed; try again.' : 'Remove attachment?')}</Body>
      {step !== 'removing' ? <Button variant="secondary" label={t('Cancel')} onPress={() => setStep('idle')} /> : null}
      <Button variant="danger" label={t('Discard')} busy={step === 'removing'} onPress={() => { void confirm(); }} />
    </>}
  </>;
}
