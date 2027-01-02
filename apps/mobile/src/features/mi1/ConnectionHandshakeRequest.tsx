import { isDemoPractice } from '../../lib/demoPracticeAnswer';
import { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { AppState } from 'react-native';
import { Modal } from '../../components/AdaptiveModal';
import { WriterSessionChanged } from '../../../../../src/lib/sessionBoundWriter.js';
import { LengthCounter } from '../../components/LengthCounter';
import { Body, Button, Heading, Screen, StatusPill } from '../../components/ui';
import { OutsidePinnedHeader } from '../../components/pinnedHeaderContext';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import type { ConnectionMatch } from '../../lib/connectionSuggestionsShared';
import { useNativeUi } from '../../lib/useNativeUi';
import { ConnectionHandshakeSignInRefused } from '../../services/chapterConnections';
import { ConnectionChoices, ConnectionField, type ConnectionTranslator } from './ConnectionControls';

export type ConnectionHandshakeDraft = { title: string; purpose: string; dataScope: 'docs_only' | 'no_member_data' | 'aggregate_only'; idempotencyKey: string };
export type ConnectionHandshakeSubmission = { target: ConnectionMatch; fields: ConnectionHandshakeDraft; noticeKey: 'handshakeSent' | 'handshakeDeclined' | 'handshakeClosed' | 'handshakePreviewSent' };

type RequestFailure = 'handshakePractice' | 'handshakeError' | 'handshakeTargetUnavailable' | 'handshakeAccessRefused' |
  'handshakeRefused' | 'handshakeSignInNotSent' | 'handshakeSignInRefused';
type RequestProblem = { reason: RequestFailure; earlierSendUnconfirmed: boolean };
const TITLE_MAX = 160;
const PURPOSE_MAX = 4000;

function requestFailure(cause: unknown): RequestFailure {
  if (cause instanceof WriterSessionChanged) return 'handshakeSignInNotSent';
  if (cause instanceof ConnectionHandshakeSignInRefused) return 'handshakeSignInRefused';
  if (isDemoPractice(cause)) return 'handshakePractice';
  const reply = cause as { code?: string; message?: string } | null;
  if (reply?.code === '42501' || (cause instanceof Error && cause.message === 'handshake_not_authorized')) {
    return 'handshakeAccessRefused';
  }
  if (reply?.code === '22023') {
    return reply.message === 'target chapter unavailable' ? 'handshakeTargetUnavailable' : 'handshakeRefused';
  }
  // An unanswered request may already have gone through.
  return 'handshakeError';
}

function failureText(tr: ConnectionTranslator, { reason, earlierSendUnconfirmed }: RequestProblem): string {
  return earlierSendUnconfirmed ? `${tr(reason)} ${tr('handshakeEarlierSendUnconfirmed')}` : tr(reason);
}

// One explicit submit joins a published suggestion to the existing two-sided
// lifecycle. Ranking, opening this sheet and selecting a scope send nothing.
export function ConnectionHandshakeRequest({ target, preview, onSubmit, onClose, tr }: {
  target: ConnectionMatch; preview: boolean; onSubmit: (fields: ConnectionHandshakeDraft) => Promise<void>; onClose: () => void; tr: ConnectionTranslator;
}) {
  const { t } = useNativeUi();
  const titleHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: TITLE_MAX });
  const purposeHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: PURPOSE_MAX });
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dataScope, setDataScope] = useState<ConnectionHandshakeDraft['dataScope']>('no_member_data');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RequestProblem | null>(null);
  const running = useRef(false);
  const active = useRef(true);
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  // An edit gives the next send a new key without resolving an earlier reply.
  const unconfirmedSend = useRef(false);
  const announce = useAccessibilityAnnouncementQueue(`connection-handshake:${target.id}`);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      // Keep the operation and its retry key alive until the reply settles.
      // Session/actor changes still unmount the owning connection session.
      if (state !== 'active' && !running.current) { setTitle(''); setPurpose(''); setError(null); onClose(); }
    });
    return () => subscription.remove();
  }, [onClose]);
  const submit = async () => {
    if (running.current || !active.current || !title.trim() || !purpose.trim()) return;
    // A lost reply can retry the same request, while editing any field starts
    // a new idempotent operation instead of reusing a key for different bytes.
    const payload = JSON.stringify([target.id, title.trim(), purpose.trim(), dataScope]);
    if (attempt.current?.payload !== payload) attempt.current = { payload, key: Crypto.randomUUID() };
    running.current = true; setBusy(true); setError(null);
    try {
      await onSubmit({ title: title.trim(), purpose: purpose.trim(), dataScope, idempotencyKey: attempt.current.key });
      if (active.current) onClose();
    } catch (cause) {
      if (active.current) {
        const reason = requestFailure(cause);
        const problem = { reason, earlierSendUnconfirmed: unconfirmedSend.current && reason !== 'handshakeError' };
        if (reason === 'handshakeError') unconfirmedSend.current = true;
        setError(problem);
        announce(failureText(tr, problem));
      }
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  };
  return <Modal visible presentationStyle="pageSheet" onRequestClose={() => { if (!running.current) onClose(); }}>
    <OutsidePinnedHeader><Screen>
      <Heading>{tr('requestHandshake')}</Heading>
      <Heading level={2}>{target.displayName}</Heading>
      <Body>{tr('handshakeConsent')}</Body>
      {preview && <StatusPill label={tr('handshakePreview')} />}
      <ConnectionField label={tr('handshakeTitle')} value={title} onChange={setTitle} maxLength={TITLE_MAX} hint={titleHint} disabled={busy} />
      <Body muted>{titleHint}</Body>
      <LengthCounter value={title} max={TITLE_MAX} />
      <ConnectionField label={tr('handshakePurpose')} value={purpose} onChange={setPurpose} maxLength={PURPOSE_MAX} hint={purposeHint} multiline disabled={busy} />
      <Body muted>{purposeHint}</Body>
      <LengthCounter value={purpose} max={PURPOSE_MAX} />
      <ConnectionChoices label={tr('handshakeBoundary')} value={dataScope} disabled={busy}
        options={['no_member_data', 'docs_only', 'aggregate_only'].map((key) => ({ key, label: tr(key) }))}
        onChange={(value) => { if (value === 'docs_only' || value === 'no_member_data' || value === 'aggregate_only') setDataScope(value); }} />
      {error && <Body accessibilityRole="alert">{failureText(tr, error)}</Body>}
      <Button label={tr('handshakeSend')} busy={busy} disabled={busy || !title.trim() || !purpose.trim()} disabledReason={t('Enter a title and purpose for the request.')} onPress={() => { void submit(); }} />
      <Button label={tr('close')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={onClose} />
    </Screen></OutsidePinnedHeader>
  </Modal>;
}
