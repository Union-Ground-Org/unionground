import type { MobileSmsConsentFailure, MobileSmsReadFailure } from '../services/supabase';

export const notificationCopy = {
  en: {
    title: 'Private notifications',
    practiceOnly: 'Practice only. The demo did not keep this.',
    privateBody: 'Notification previews never include sensitive issue details.',
    checkingStatus: 'Checking this phone’s notification status…',
    statusLoadFailed: 'We couldn’t load this phone’s notification status.',
    reconnectBody: 'Reconnect this phone to restore private notifications.',
    registeredApple: 'Registered with Apple push. Previews never include sensitive issue details.',
    registeredAndroid: 'Registered with Android push. Previews never include sensitive issue details.',
    enable: 'Enable', reconnect: 'Reconnect', disable: 'Disable', working: 'Working…',
    enabledTitle: 'Notifications enabled',
    enabledBody: 'This phone is registered. Notification previews remain private.',
    unavailableTitle: 'Notifications unavailable',
    unavailableBody: 'Check notification permission and your connection, then try again.',
    disabledTitle: 'Notifications disabled',
    disabledBody: 'This phone will no longer receive notifications.',
    disableFailedTitle: 'Could not disable notifications',
    disableFailedBody: 'Check your connection and try again.',
  },
  es: {
    title: 'Notificaciones privadas',
    practiceOnly: 'Solo para practicar. La demostración no guardó esto.',
    privateBody: 'Las vistas previas nunca incluyen detalles confidenciales de asuntos.',
    checkingStatus: 'Comprobando el estado de las notificaciones de este teléfono…',
    statusLoadFailed: 'No se pudo cargar el estado de las notificaciones de este teléfono.',
    reconnectBody: 'Vuelve a conectar este teléfono para restaurar las notificaciones privadas.',
    registeredApple: 'Registrado con Apple Push. Las vistas previas nunca incluyen detalles confidenciales de asuntos.',
    registeredAndroid: 'Registrado con Android Push. Las vistas previas nunca incluyen detalles confidenciales de asuntos.',
    enable: 'Activar', reconnect: 'Reconectar', disable: 'Desactivar', working: 'Procesando…',
    enabledTitle: 'Notificaciones activadas',
    enabledBody: 'Este teléfono está registrado. Las vistas previas permanecen privadas.',
    unavailableTitle: 'Notificaciones no disponibles',
    unavailableBody: 'Revisa el permiso de notificaciones y tu conexión, e inténtalo de nuevo.',
    disabledTitle: 'Notificaciones desactivadas',
    disabledBody: 'Se eliminó el registro protegido de notificaciones de este teléfono.',
    disableFailedTitle: 'No se pudieron desactivar las notificaciones',
    disableFailedBody: 'Revisa tu conexión e inténtalo de nuevo.',
  },
} as const;

export function notificationCopyFor(language: string | null | undefined) {
  return notificationCopy[language === 'es' ? 'es' : 'en'];
}

export type SmsConsentFeedback = MobileSmsConsentFailure | 'proofUnavailable';

const smsConsentCopy = {
  en: {
    invalidPhone: 'The number’s format was not accepted. Check the country code and digits, then try again.',
    chapterUnavailable: 'SMS is no longer active for your campaign. Refresh SMS settings to check its availability.',
    signIn: 'Your sign-in could not be verified. Sign in again to change SMS consent.',
    notSent: 'This phone could not prepare the SMS consent change. It was not sent. Try again.',
    proofUnavailable: 'This phone could not verify your sign-in. The SMS consent change was not sent. Try again.',
    unconfirmed: 'We could not confirm the SMS consent change. Tap Refresh SMS settings to check before trying again.',
    statusUnknown: 'Current SMS status is unknown.',
  },
  es: {
    invalidPhone: 'No se aceptó el formato del número. Revisa el código de país y los dígitos y vuelve a intentarlo.',
    chapterUnavailable: 'El servicio de SMS ya no está activo para tu campaña. Actualiza los ajustes de SMS para comprobar si está disponible.',
    signIn: 'No se pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cambiar el consentimiento para SMS.',
    notSent: 'Este teléfono no pudo preparar el cambio de consentimiento para SMS. No se envió. Vuelve a intentarlo.',
    proofUnavailable: 'Este teléfono no pudo verificar tu inicio de sesión. El cambio de consentimiento para SMS no se envió. Vuelve a intentarlo.',
    unconfirmed: 'No pudimos confirmar el cambio de consentimiento para SMS. Pulsa Actualizar los ajustes de SMS para comprobarlo antes de volver a intentarlo.',
    statusUnknown: 'Se desconoce el estado actual de SMS.',
  },
} satisfies Record<'en' | 'es', Record<SmsConsentFeedback | 'statusUnknown', string>>;

export function smsConsentCopyFor(language: string | null | undefined) {
  return smsConsentCopy[language === 'es' ? 'es' : 'en'];
}

export function smsConsentFailureKind(error: unknown): MobileSmsConsentFailure {
  const cause = error instanceof Error ? error.cause : null;
  switch (cause) {
    case 'invalidPhone':
    case 'chapterUnavailable':
    case 'signIn':
    case 'notSent':
      return cause;
    default:
      return 'unconfirmed';
  }
}

export type SmsStatusFailure = MobileSmsReadFailure | 'proofUnavailable';

const smsStatusCopy = {
  en: {
    connection: 'Check your connection and try refreshing SMS settings again.',
    signIn: 'Sign in again to check your SMS status.',
    access: 'The service refused access to your SMS status.',
    rateLimit: 'The service is limiting SMS status requests. Wait a moment and try again.',
    service: 'The service couldn’t load your SMS status. Try again in a moment.',
    proofUnavailable: 'We couldn’t verify your sign-in on this device to check SMS status. Try again.',
    unknown: 'SMS status could not be refreshed. Try again.',
  },
  es: {
    connection: 'Revisa tu conexión e intenta actualizar los ajustes de SMS de nuevo.',
    signIn: 'Vuelve a iniciar sesión para comprobar el estado de SMS.',
    access: 'El servicio denegó el acceso al estado de SMS.',
    rateLimit: 'El servicio está limitando las solicitudes del estado de SMS. Espera un momento y vuelve a intentarlo.',
    service: 'El servicio no pudo cargar el estado de SMS. Vuelve a intentarlo en un momento.',
    proofUnavailable: 'No pudimos verificar tu inicio de sesión en este dispositivo para comprobar el estado de SMS. Vuelve a intentarlo.',
    unknown: 'No se pudo actualizar el estado de SMS. Vuelve a intentarlo.',
  },
} satisfies Record<'en' | 'es', Record<SmsStatusFailure, string>>;

export function smsStatusFailureText(language: string | null | undefined, failure: SmsStatusFailure): string {
  return smsStatusCopy[language === 'es' ? 'es' : 'en'][failure];
}

export function smsStatusFailureKind(error: unknown): MobileSmsReadFailure {
  const cause = error instanceof Error ? error.cause : null;
  switch (cause) {
    case 'connection':
    case 'signIn':
    case 'access':
    case 'rateLimit':
    case 'service':
      return cause;
    default:
      return 'unknown';
  }
}
