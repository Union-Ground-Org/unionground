import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Session } from '@supabase/supabase-js';

import { bundledLegalReleaseFiles } from '../../../../src/lib/legalReleaseBundle.js';
import { PROBLEM_CATEGORIES, PROBLEM_DESCRIPTION_MAX, createProblemForm, reportClient, type ProblemCategory } from '../../../../src/lib/problemReports.js';
import { mobileConfig } from '../lib/config';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { useAppActive } from '../state/useAppActive';
import { nativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { agreesOnScope, keepReportProblem, readReportProblem, reportProblemPlace } from '../lib/reportProblemDraft';
import { useApp } from '../state/AppProvider';
import { nativeAppVersion, nativePlatform, nativeTroubleshootingTrail } from '../services/troubleshootingCapture';
import { captureSessionWriter, createCapturedSessionRpcClient } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { DisabledStateBoundary } from './DisabledStateBoundary';
import { SwitchControl } from './SwitchControl';
import { Text, TextInput } from './Text';
import { Body, Button, Notice } from './ui';

const COPY = {
  en: {
    title: 'Report a problem',
    intro: 'Union Ground receives your account, organization, screen ID and app version. Leave out passwords and private information.',
    cancel: 'Cancel',
    category: 'What went wrong?',
    categories: { 'not-loading': 'Something didn’t load', 'not-saving': 'Something didn’t save', 'looks-wrong': 'Something looks wrong', other: 'Something else' } as Record<ProblemCategory, string>,
    description: `What happened? (optional, up to ${PROBLEM_DESCRIPTION_MAX} characters)`,
    count: (count: number) => `${count} of ${PROBLEM_DESCRIPTION_MAX} characters`,
    includeSteps: 'Include recent steps, errors and request IDs from this session, without text I entered',
    limit: 'You can send up to 5 reports in 24 hours.',
    send: 'Send report',
    sending: 'sending your report',
    sent: (number: string) => `Report ${number} sent. Quote this number if you contact us.`,
    limited: 'You’ve sent 5 reports in the last 24 hours. Try again later.',
    off: 'Reporting is turned off right now.',
    session: 'Your sign-in changed or expired. Sign in again before sending.',
    scope: 'We could not match your organization. Close Settings, open it again and try once more.',
    organization: 'You belong to more than one organization. Choose your campaign in the one this report is about, then send again.',
    diagnostics: 'Recent steps are unavailable. Uncheck Include recent steps to send without them.',
    invalid: 'Check the report details. Reopen this page if the problem continues.',
    offline: 'We could not check reporting access. Check your connection and try again.',
    interrupted: 'The app paused before sending your report. You can send it now.',
    uncertain: 'We could not confirm delivery. Send again unchanged to recover the same receipt. Editing or cancelling starts a new report and cannot recall the first one.',
    unavailable: 'We could not assign a report number. Try again.',
  },
  es: {
    title: 'Informar un problema',
    intro: 'Union Ground recibe tu cuenta, organización, identificador de pantalla y versión de la aplicación. No incluyas contraseñas ni información privada.',
    cancel: 'Cancelar',
    category: '¿Qué salió mal?',
    categories: { 'not-loading': 'Algo no cargó', 'not-saving': 'Algo no se guardó', 'looks-wrong': 'Algo se ve mal', other: 'Otra cosa' } as Record<ProblemCategory, string>,
    description: `¿Qué pasó? (opcional, hasta ${PROBLEM_DESCRIPTION_MAX} caracteres)`,
    count: (count: number) => `${count} de ${PROBLEM_DESCRIPTION_MAX} caracteres`,
    includeSteps: 'Incluir pasos recientes, errores e identificadores de solicitudes de esta sesión, sin el texto que escribí',
    limit: 'Puedes enviar hasta 5 informes en 24 horas.',
    send: 'Enviar informe',
    sending: 'enviando tu informe',
    sent: (number: string) => `Informe ${number} enviado. Menciona este número si nos contactas.`,
    limited: 'Ya enviaste 5 informes en las últimas 24 horas. Inténtalo más tarde.',
    off: 'Los informes están desactivados en este momento.',
    session: 'Tu sesión cambió o venció. Vuelve a iniciar sesión antes de enviar.',
    scope: 'No pudimos confirmar tu organización. Cierra Ajustes, vuelve a abrirla e inténtalo otra vez.',
    organization: 'Perteneces a más de una organización. Elige tu campaña en la organización a la que se refiere este informe y vuelve a enviarlo.',
    diagnostics: 'Los pasos recientes no están disponibles. Desmarca Incluir pasos recientes para enviar sin ellos.',
    invalid: 'Revisa los datos del informe. Si el problema continúa, vuelve a abrir esta página.',
    offline: 'No pudimos comprobar el acceso a los informes. Revisa tu conexión e inténtalo de nuevo.',
    interrupted: 'La aplicación se pausó antes de enviar el informe. Puedes enviarlo ahora.',
    uncertain: 'No pudimos confirmar la entrega. Vuelve a enviar sin cambios para recuperar el mismo número. Editar o cancelar inicia un informe nuevo y no retira el primero.',
    unavailable: 'No pudimos asignar un número de informe. Inténtalo de nuevo.',
  },
};

// Inline in Account > Help, using the screen id already shown there.
export function ReportProblem({ session, screenId, organization, connected }: {
  session: Session; screenId: string; organization: string | null; connected: boolean;
}) {
  const { language } = useNativeUi();
  const copy = COPY[language === 'es' ? 'es' : 'en'];
  const theme = useTheme();
  const active = useAppActive();
  // Account keys this form by login and organization. The writer checks the
  // live token each time, so a refresh does not retire an unchanged draft.
  // The session check on every return to the app unmounts Account's rows; an
  // open form waits in memory and comes back with its words and receipt key.
  const login = sessionIDFromAccessToken(session.access_token ?? '');
  const app = useApp();
  const place = reportProblemPlace({ ...app, organizationID: organization }, login);
  const create = () => {
    const port = {
      organization, origin: mobileConfig.portalBaseUrl, files: bundledLegalReleaseFiles,
      client: reportClient(() => captureSessionWriter(session).session(),
        login, sessionIDFromAccessToken, createCapturedSessionRpcClient),
    };
    return { place, port, form: createProblemForm(port) };
  };
  const [taken, setTaken] = useState(() => readReportProblem(place) ?? create());
  let current = taken;
  // Account keeps its key when "not known yet" becomes "none": a form kept from
  // an organization or chapter that is now known to have ended goes here.
  if (!agreesOnScope(taken.place, place)) {
    current = create();
    setTaken(current);
  }
  const { form, port } = current;
  // Opened before the account reads named the organization: use it once known.
  if (organization && port.organization === null) port.organization = organization;
  const { open, available, busy, category, description, includeSteps, reason, blocked, number } =
    useSyncExternalStore(form.subscribe, form.snapshot, form.snapshot);
  useLayoutEffect(() => form.connect(), [form]);
  const keep = open || number !== null;
  useEffect(() => keepReportProblem({ login: place.login, organization: place.organization, chapter: place.chapter }, form, port, keep),
    [place.login, place.organization, place.chapter, form, port, keep]);
  useEffect(() => {
    if (active && connected) void form.refresh();
  }, [active, connected, form]);

  function send() {
    void form.send({ trail: nativeTroubleshootingTrail, page: screenId, platform: nativePlatform(), version: nativeAppVersion() });
  }

  if (!open) return <>
    {number ? <Notice tone="good" accessibilityRole="none" spoken={nativeUiText(language)('Your report was sent.')}>{copy.sent(number)}</Notice> : null}
    {available ? <Button label={copy.title} variant="secondary" onPress={form.open} /> : null}
  </>;
  const failure = reason ?? blocked;
  const warning = reason === 'uncertain' && blocked
    ? `${copy.uncertain} ${copy[blocked]}`
    : failure && copy[failure];
  return (
    <View style={styles.choices}>
      <Body>{copy.intro}</Body>
      <Text accessibilityRole="header" style={[styles.label, { color: theme.foreground }]}>{copy.category}</Text>
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {PROBLEM_CATEGORIES.map((value) => (
          <Button key={value} label={copy.categories[value]} accessibilityRole="radio" selected={category === value}
            variant={category === value ? 'primary' : 'secondary'} busy={busy} onPress={() => form.change({ category: value })} />
        ))}
      </View>
      <Text style={[styles.label, { color: theme.foreground }]} nativeID="report-problem-description">{copy.description}</Text>
      <TextInput
        accessibilityLabel={copy.description}
        editable={!busy}
        value={description}
        onChangeText={(value) => form.change({ description: value })}
        maxLength={PROBLEM_DESCRIPTION_MAX}
        multiline
        keyboardAppearance={theme.appearance}
        style={[styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.card }]}
      />
      <Body muted>{copy.count(description.length)}</Body>
      <View style={styles.row}>
        <DisabledStateBoundary disabled={busy} accessibilityRole="switch" accessibilityLabel={`${copy.includeSteps}, ${copy.sending}`} checked={includeSteps}>
          <SwitchControl busy={busy} accessibilityLabel={copy.includeSteps} value={includeSteps} onValueChange={(value) => form.change({ includeSteps: value })} />
        </DisabledStateBoundary>
        <Body style={styles.flex}>{copy.includeSteps}</Body>
      </View>
      <Body muted>{copy.limit}</Body>
      <Button label={copy.send} busy={busy} onPress={send} />
      <Button label={copy.cancel} variant="secondary" busy={busy} onPress={form.cancel} />
      {warning ? <Notice>{warning}</Notice> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 16, lineHeight: 22, ...typeface.controlStrong, marginTop: spacing.sm },
  choices: { gap: spacing.xs },
  input: { minHeight: 96, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.sm, fontSize: 16, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
