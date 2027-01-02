import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInput as NativeTextInput } from 'react-native';
import { Text, TextInput } from './Text';

import { Body, Button } from './ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { authCallbackLanguage } from '../lib/authCallbackRecovery';
import { nativeUiText } from '../lib/nativeUiCopy';
import { PASSWORD_SIGN_IN_UNREACHABLE } from '../services/passwordSignIn';
import { requestEmailPasswordReset, resetRequestEmailValid, type EmailAuthFailure } from '../services/emailAuth';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { SIGNED_OUT_CONTROL_RADIUS, useSignedOutLayout } from '../theme/signedOutLayout';

import { typeface } from '../theme/typeface';
export const COPY = {
  en: {
    title: 'Reset your password',
    intro: 'Enter the email address for your account. If it has an account, we will email a private link to choose a new password. Open the link on this phone to continue in the app.',
    email: 'Email address', submit: 'Email me a reset link', sending: 'Sending…', back: 'Back to sign in',
    sent: (address: string) => `If ${address} has an account, a reset link is on its way. It works once, for 15 minutes, and only the newest link works. Nothing arrived? Check your spam folder, then ask for a new link.`,
    // Said in place of the address.
    thisAddress: 'this address',
    invalid: 'Enter a full email address, like you@example.org.',
    needsEmail: 'Type your email address first.',
    'rate-limited': 'Too many attempts. Wait before trying again.',
    unavailable: 'The reset request could not be sent. Try again or ask your Admin for help.',
  },
  es: {
    title: 'Restablece tu contraseña',
    intro: 'Escribe el correo de tu cuenta. Si tiene una cuenta, te enviaremos un enlace privado para elegir una contraseña nueva. Abre el enlace en este teléfono para continuar en la app.',
    email: 'Correo electrónico', submit: 'Envíame un enlace', sending: 'Enviando…', back: 'Volver a entrar',
    sent: (address: string) => `Si ${address} tiene una cuenta, el enlace va en camino. Funciona una sola vez, durante 15 minutos, y solo funciona el más reciente. ¿No llegó nada? Revisa el correo no deseado y pide un enlace nuevo.`,
    thisAddress: 'esta dirección',
    invalid: 'Escribe un correo completo, como tu@example.org.',
    needsEmail: 'Primero escribe tu correo electrónico.',
    'rate-limited': 'Demasiados intentos. Espera antes de volver a intentar.',
    unavailable: 'No se pudo enviar la solicitud. Inténtalo de nuevo o pide ayuda a tu Administrador/a.',
  },
};

// Self-service reset from the native sign-in screen
// (BUG-UG-NATIVE-NO-FORGOT-PASSWORD-20261018). The emailed link opens
// the app's existing auth callback, which finishes the reset with two-step
// verification; nothing here touches a credential.
export function PasswordResetRequest({ initialEmail, onBack }: { initialEmail: string; onBack: (email: string) => void }) {
  const theme = useTheme();
  // The signed-out screens' 10 field corner only inside their
  // layout. Every place that shows this form sets that layout, the email-link
  // screen included while it offers the reset (ledger 1471).
  const signedOut = useSignedOutLayout();
  const { memberLanguage } = useApp();
  // Signed out, the member's saved language is usually unknown; the device
  // locale picks the copy and the language of the email.
  const locale = authCallbackLanguage(memberLanguage, Intl.DateTimeFormat().resolvedOptions().locale);
  const copy = COPY[locale];
  const offline = nativeUiText(locale)(PASSWORD_SIGN_IN_UNREACHABLE);
  const failureMessage = (status: EmailAuthFailure) => status === 'offline' ? offline
    : status === 'rate-limited' ? copy['rate-limited'] : copy.unavailable;
  const queueAnnouncement = useAccessibilityAnnouncementQueue('password-reset-request');
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const [email, setEmail] = useState(initialEmail.trim());
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [failure, setFailure] = useState<EmailAuthFailure | null>(null);
  // UX-UNIONGROUND-AUDIT-SIGNEDOUT-FIELD-STATES-UNCLEAR-20261207 (#12768, App
  // reset password): Send stays a live primary; an empty or malformed address
  // is refused at the field, which turns to its error colour with the message
  // right under it, instead of a pale disabled button and grey help text.
  const [tried, setTried] = useState(false);
  const fieldRef = useRef<NativeTextInput | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const emailValid = resetRequestEmailValid(email);

  async function submit() {
    if (inFlight.current || !emailValid) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await requestEmailPasswordReset(email, locale);
      if (!mounted.current) return;
      if (result.status === 'sent') setSent(email.trim());
      else setFailure(result.status);
      // The shared queue speaks on both platforms; a live region alone is silent on iOS.
      // The page shows the address; said aloud, it could be heard by the next person.
      queueAnnouncement(result.status === 'sent' ? copy.sent(copy.thisAddress)
        : failureMessage(result.status));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  // #13224 follow-up: the field shows its error only after a
  // refused Send, and editing the field clears it, as the web reset page does.
  const fieldError = tried && !emailValid ? (email.trim() ? copy.invalid : copy.needsEmail) : null;
  function send() {
    if (!emailValid) {
      setTried(true);
      queueAnnouncement(email.trim() ? copy.invalid : copy.needsEmail);
      fieldRef.current?.focus();
      return;
    }
    void submit();
  }
  const failureText = failure ? failureMessage(failure) : null;
  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={2} style={[styles.title, { color: theme.foreground }]}>{copy.title}</Text>
      {sent ? (
        <Body accessibilityRole="alert">{copy.sent(sent)}</Body>
      ) : (
        <>
          <Body muted>{copy.intro}</Body>
          <Text maxFontSizeMultiplier={2} style={[styles.label, { color: theme.foreground }]}>{copy.email}</Text>
          <View style={styles.field}>
            <TextInput
              ref={fieldRef}
              accessibilityLabel={copy.email}
              accessibilityHint={fieldError ?? undefined}
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              spellCheck={false}
              keyboardType="email-address"
              keyboardAppearance={theme.appearance}
              selectionColor={theme.primary}
              returnKeyType="send"
              placeholder="you@example.org"
              placeholderTextColor={theme.quietForeground}
              value={email}
              editable={!busy}
              onChangeText={(value) => { setEmail(value); setTried(false); }}
              maxFontSizeMultiplier={2}
              onSubmitEditing={send}
              style={[styles.input, { borderRadius: signedOut ? SIGNED_OUT_CONTROL_RADIUS : radii.md }, fieldError ? [styles.inputError, { borderColor: theme.destructive }] : { borderColor: theme.border }, { backgroundColor: theme.input, color: theme.foreground }]}
            />
            {fieldError ? <Body style={{ color: theme.destructive }}>{fieldError}</Body> : null}
          </View>
          {/* Button system B: the view's one main action is the filled primary
              (#13542); Back to sign in is the underlined tertiary. */}
          <Button label={busy ? copy.sending : copy.submit} busy={busy} onPress={send} />
        </>
      )}
      {failureText ? (
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{failureText}</Body>
      ) : null}
      {/* Back stays available while a request is in flight; unmounting drops its result. */}
      {/* g6-021: a refused address is not carried back to sign in. */}
      <Button label={copy.back} variant="quiet" onPress={() => onBack(sent ?? (emailValid ? email.trim() : ''))} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  title: { fontSize: 20, lineHeight: 26, ...typeface.heading },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  field: { gap: spacing.xs },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, paddingHorizontal: spacing.lg, fontSize: 17 },
  // Two points of border keep the text where it was: padding gives back one.
  inputError: { borderWidth: 2, paddingHorizontal: spacing.lg - 1 },
});
