import type { ReactNode } from 'react';
import { Body, Button } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { useStaffCaseWords } from './staffCaseCopy';

/** Why no time can be typed, or a typed one sent, yet. */
export function useGroupClockReason(reading: boolean): string {
  const w = useStaffCaseWords();
  return reading ? w('Loading the group time zone…', 'Cargando la zona horaria del grupo…')
    : w('The group’s time zone could not be loaded. Load it again to choose a date and time.', 'No se pudo cargar la zona horaria del grupo. Vuelve a cargarla para elegir una fecha y hora.');
}

// The clock a form's times are typed on, named above its fields (#9446). Until
// that clock is read there is no field, so no time is typed on the phone's own.
export function GroupClockNote({ zone, reading, busy = false, onRetry, children }: {
  zone: string | null;
  reading: boolean;
  busy?: boolean;
  onRetry: () => void;
  children: (zone: string) => ReactNode;
}) {
  const { t, language } = useNativeUi();
  const w = useStaffCaseWords();
  const reason = useGroupClockReason(reading);
  if (zone) {
    const place: string = zonePlaceLabel(zone, language);
    return <><Body muted>{w(`Group time zone: ${place}`, `Zona horaria del grupo: ${place}`)}</Body>{children(zone)}</>;
  }
  if (reading) return <Body muted>{reason}</Body>;
  return <>
    <Body accessibilityRole="alert">{reason}</Body>
    <Button label={w('Reload group time zone', 'Volver a cargar la zona horaria del grupo')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={onRetry} />
  </>;
}
