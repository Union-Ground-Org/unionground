import type { NativeUiKey } from '../../lib/nativeUiCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { StatusPill } from '../../components/StatusPill';
import { Body, Button, Card, Heading, Screen, StateMessage } from '../../components/ui';
import {
  canManageIntegrations,
  defaultProviderRecord,
  getScimControlSurface,
  INTEGRATION_PROVIDER_CATALOG,
  INTEGRATION_PROVIDER_IDS,
  integrationControlSurface,
  isActivatableProvider,
  showsProviderStatusCards,
  toIntegrationActor,
  type IntegrationLoadState,
  type NativeOrganizationActor,
} from '../../lib/mi1Shared';
import {
  isMfaRequiredRpcError,
  isNotAuthorizedRpcError,
  loadMobileIntegrationProviders,
  loadMobileScimReleased,
  type MobileIntegrationProvider,
} from '../../services/supabase';
import { statusStateForLabel } from '../../theme/statusRamp';

const connectionStatusLabels = new Map<string, NativeUiKey>([
  ['unset', 'Not set up'],
  ['requested', 'Setup requested'],
  ['configured', 'Configured'],
  ['connected', 'Connected'],
  ['degraded', 'Needs attention'],
  ['revoked', 'Revoked'],
  ['disabled', 'Disabled'],
]);

// Screen-specific copy stays local: the shared provider catalog also feeds the web app.
const SPANISH_SETUP_COPY = {
  'Admin or campaign chair only': 'Solo para Administradores/as o la presidencia',
  'Preview catalog': 'Vista previa del catálogo',
  'This preview shows the connection catalog. Current status is not loaded here.': 'Esta vista previa muestra el catálogo de conexiones. Aquí no se carga el estado actual.',
  'Loading setup': 'Cargando configuración',
  'Loading current connection status.': 'Cargando el estado actual de las conexiones.',
  'Two-step required': 'Se requiere el inicio de sesión en dos pasos',
  'Setup unavailable': 'Configuración no disponible',
  'Connection status could not be loaded. Try again.': 'No se pudo cargar el estado de las conexiones. Inténtalo de nuevo.',
  'Organization setup': 'Configuración de la organización',
  'Campaigns can change their own settings.': 'Las campañas pueden cambiar su propia configuración.',
};

const nativeProviderSummaries = new Map<string, NativeUiKey>([
  ['twilio', 'After your organization sets up Twilio, workers can choose to get text message updates from their campaign.'],
  ['google_drive', 'An Admin can connect your organization’s Google Drive account from the Knowledge library on the website.'],
  ['customer_webhooks', 'Send a test event to a secure web address your organization chooses. Union Ground tries again automatically if delivery fails. Copy the secret your service uses to verify deliveries. It’s shown only once.'],
  ['customer_api', 'Your tool can use an API key to check whether the key is valid and which organization it belongs to. Copy the key when you create it. It’s shown only once.'],
]);

const SPANISH_PROVIDER_COPY: Partial<Record<keyof typeof INTEGRATION_PROVIDER_CATALOG, { label?: string; summary?: string }>> = {
  constant_contact: { summary: 'Conecta la cuenta de tu organización para sincronizar contactos y estadísticas de interacción. Union Ground no ofrece una cuenta compartida.' },
  customer_api: { label: 'Claves de API' },
  scim: {
    label: 'Aprovisionamiento SCIM',
    summary: 'Tu proveedor de identidad invita, actualiza y da de baja a trabajadores mediante SCIM 2.0. Quien sea Administrador/a de la organización lo activa, elige una campaña predeterminada y emite un token en la pestaña SCIM.',
  },
};

const SPANISH_SCIM_MESSAGE = 'Quien sea Administrador/a configura el aprovisionamiento de directorios SCIM en el sitio web (Integraciones, pestaña SCIM). Está desactivado hasta que tu organización lo encienda y solo envía invitaciones: nadie recibe una cuenta hasta que acepte la invitación.';

export function IntegrationControlsScreen({ actor, persisted }: { actor: NativeOrganizationActor; persisted: boolean }) {
  // The shared authorization helper is untyped JavaScript; pin its verdict to
  // a boolean at this boundary.
  const { catalogLabel, language, t } = useNativeUi();
  const spanish = language === 'es';
  const setupCopy = (english: keyof typeof SPANISH_SETUP_COPY) => spanish ? SPANISH_SETUP_COPY[english] : english;
  const manager: boolean = canManageIntegrations(toIntegrationActor(actor)) === true;
  const scim = getScimControlSurface();
  const [providers, setProviders] = useState<MobileIntegrationProvider[]>([]);
  const [loadState, setLoadState] = useState<IntegrationLoadState>('idle');
  const [attempt, setAttempt] = useState(0);
  // Status is org-scoped. Reset before paint when the actor organization
  // changes so a prior ready/mfa/error frame cannot render under a new tenant.
  const [statusOrganizationId, setStatusOrganizationId] = useState(actor.organizationId);
  if (statusOrganizationId !== actor.organizationId) {
    setStatusOrganizationId(actor.organizationId);
    setProviders([]);
    setLoadState('idle');
  }

  // Directory sync (SCIM) is held with single sign-on (#9037): its card shows
  // only after this organization's read answers released. Held, unread, or in
  // the preview catalog, no card names it. Try again reads it again too.
  const [scimRelease, setScimRelease] = useState<{ organizationId: string | null; released: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    if (!manager || !persisted) return () => { active = false; };
    const organizationId = actor.organizationId;
    loadMobileScimReleased()
      .then((released) => { if (active) setScimRelease({ organizationId, released }); })
      .catch(() => { if (active) setScimRelease({ organizationId, released: false }); });
    return () => { active = false; };
  }, [actor.organizationId, manager, persisted, attempt]);
  const scimReleased = scimRelease?.organizationId === actor.organizationId && scimRelease.released;

  useEffect(() => {
    let active = true;
    if (!manager || !persisted) {
      setProviders([]);
      setLoadState('idle');
      return () => { active = false; };
    }
    setProviders([]);
    setLoadState('loading');
    loadMobileIntegrationProviders().then((rows) => {
      if (!active) return;
      setProviders(rows);
      setLoadState('ready');
    }).catch((error: unknown) => {
      if (!active) return;
      setProviders([]);
      setLoadState(
        isMfaRequiredRpcError(error)
          ? 'mfa'
          : isNotAuthorizedRpcError(error)
            ? 'unauthorized'
            : 'error',
      );
    });
    return () => { active = false; };
  }, [actor.organizationId, manager, persisted, attempt]);

  const boundLoadState: IntegrationLoadState = statusOrganizationId === actor.organizationId
    ? loadState
    : 'idle';
  const surface = integrationControlSurface(manager, persisted, boundLoadState);
  const showStatusCards = showsProviderStatusCards(surface);
  // The shared catalogue carries no Stripe dues entry (Union Ground leaves
  // dues out); directory sync shows only once it is released.
  const catalogIds = INTEGRATION_PROVIDER_IDS.filter((id) => id !== 'scim' || (showStatusCards && scimReleased));

  return (
    <Screen>
      <Heading>{catalogLabel('Integrations')}</Heading>
      <Body muted>{t('See which optional services are connected for your organization.')}</Body>
      {surface === 'forbidden' ? (
        <StateMessage title={setupCopy('Admin or campaign chair only')} body={catalogLabel('Only organization Admins and the campaign chair set up connected services. This role cannot start a connection.')} />
      ) : surface === 'preview' ? (
        <StateMessage title={setupCopy('Preview catalog')} body={setupCopy('This preview shows the connection catalog. Current status is not loaded here.')} />
      ) : surface === 'loading' ? (
        <StateMessage loading title={setupCopy('Loading setup')} body={setupCopy('Loading current connection status.')} />
      ) : surface === 'mfa' ? (
        <StateMessage title={setupCopy('Two-step required')} body={catalogLabel('Complete two-step sign-in, then reopen connected services.')} />
      ) : surface === 'error' ? (
        <StateMessage
          title={setupCopy('Setup unavailable')}
          body={setupCopy('Connection status could not be loaded. Try again.')}
          action={<Button label={t('Try again')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} />}
        />
      ) : (
        <StateMessage title={setupCopy('Organization setup')} body={t('Each service’s status is below. Changes are made on the website, under Integrations.')} />
      )}
      {(surface === 'preview' || showStatusCards) ? catalogIds.map((id) => {
        const entry = INTEGRATION_PROVIDER_CATALOG[id as keyof typeof INTEGRATION_PROVIDER_CATALOG];
        const translated = spanish ? SPANISH_PROVIDER_COPY[id as keyof typeof SPANISH_PROVIDER_COPY] : undefined;
        // Status pills may only carry truth read for this organization: the
        // preview catalog stays status-free, and unset/disabled fallbacks
        // exist solely on the ready surface after a successful status read.
        const persistedRecord = showStatusCards ? providers.find((row) => row.provider === id) : undefined;
        const record = persistedRecord ?? (showStatusCards ? defaultProviderRecord(id) : undefined);
        const status = record?.status ?? 'unset';
        const activatable = isActivatableProvider(id);
        const nativeSummary = nativeProviderSummaries.get(id);
        return (
          <Card key={id}>
            <View style={{ gap: 8 }}>
              <Heading level={3}>{translated?.label ?? entry.label}</Heading>
              {showStatusCards ? (
                <StatusPill
                  label={t(connectionStatusLabels.get(status) ?? 'Connection status unavailable')}
                  state={statusStateForLabel(status)}
                />
              ) : null}
              <Body muted>{nativeSummary ? t(nativeSummary) : translated?.summary ?? catalogLabel(entry.setupSummary)}</Body>
              {id === 'scim' ? (
                <Body>{spanish ? SPANISH_SCIM_MESSAGE : scim.publicMessage}</Body>
              ) : activatable ? (
                <Body muted>
                  {persistedRecord?.allowChapterOverrides ? setupCopy('Campaigns can change their own settings.') + ' ' : ''}
                  {t('To change this connection, use Integrations on the website.')}
                </Body>
              ) : null}
            </View>
          </Card>
        );
      }) : null}
    </Screen>
  );
}
