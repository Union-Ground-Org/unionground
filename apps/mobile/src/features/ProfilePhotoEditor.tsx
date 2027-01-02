import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';

import { Body, Button, Card, Heading, Notice, useOutcomeAnnouncement } from '../components/ui';
import { useHeldScreenScope } from '../lib/heldScreenScope';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { useNativeUi } from '../lib/useNativeUi';
import { CROPPED_PHOTO_MB, PHOTO_PREFIX, PICKED_PHOTO_MB, PhotoError, photoAccess, photoPractice, requestPhoto, type PhotoAccess, type PhotoResult } from '../services/profilePhoto';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import { invalidateProfilePhotos } from './ProfilePhoto';

function problem(cause: unknown, selecting: boolean): NativeUiKey {
  if (cause instanceof PhotoError) {
    switch (cause.message) {
      case 'scope': case 'unauthenticated': return 'Check your sign-in and campaign before trying again.';
      case 'permission': return 'Photo access is off. Allow access in phone settings and try again.';
      case 'too-large': return 'The photo is too large. Choose a smaller one.';
      case 'invalid-image': return 'This photo could not be read. Choose another photo.';
      case 'picker': return 'Photos could not open. Check photo access and try again.';
    }
  }
  return selecting ? 'This photo could not be read. Choose another photo.' : 'The change could not be confirmed. Check your connection and try again.';
}

// A system picker can put the app in the background. Keep the crop only in
// this mounted editor, hidden until the same login and chapter are confirmed.
export function ProfilePhotoEditor({ invitation = false }: { invitation?: boolean }) {
  const app = useApp();
  const { t } = useNativeUi();
  const access = photoAccess(app);
  const holding = app.mode === 'booting' || app.privacyCovered || app.locked || app.sessionRestrictionPending;
  const key = useHeldScreenScope(holding, [app.session?.user.id], [
    app.session?.access_token && sessionIDFromAccessToken(app.session.access_token),
    app.organizationID, app.dashboard?.member.chapterID, app.authorizedRoles, app.chosenStaffRole,
  ]);
  if (!access && !invitation && photoPractice(app)) return <Card>
    <Heading level={2}>{t('Profile photo')}</Heading>
    <Button label={t('Add photo')} disabled disabledReason={t('Practice only. Photos can\'t be saved on a shared demo account, so everyone here shows initials.')} onPress={() => undefined} />
  </Card>;
  return access || (holding && app.session?.access_token && sessionIDFromAccessToken(app.session.access_token)) ? <Editor key={key} access={access} invitation={invitation} /> : null;
}

function Editor({ access, invitation }: { access: PhotoAccess | null; invitation: boolean }) {
  const { t } = useNativeUi();
  const focused = useIsFocused();
  const router = useRouter();
  const [result, setResult] = useState<PhotoResult | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [candidate, setCandidate] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ error: boolean; key: NativeUiKey } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const running = useRef(false);
  const { viewerId, chapterId, token } = access ?? {};
  useEffect(() => {
    let current = true;
    setResult(null);
    setReadFailed(false);
    if (focused && viewerId && chapterId && token) {
      void requestPhoto({ viewerId, chapterId, token }, { action: 'read', userId: viewerId })
        .then((read) => { if (current) setResult(read); })
        .catch(() => { if (current) setReadFailed(true); });
    }
    return () => { current = false; };
  }, [viewerId, chapterId, token, focused, attempt]);

  useOutcomeAnnouncement(outcome && !outcome.error ? t(outcome.key) : null);

  if (!access || !focused) return null;
  if (invitation && (!result || result.photo || result.skipped)) return null;
  const run = async (action: 'choose' | 'save' | 'remove' | 'skip') => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      if (action === 'choose') {
        const { pickProfilePhoto } = await import('../services/attachments');
        const picked = await pickProfilePhoto();
        if (picked) setCandidate(picked);
        return;
      }
      if (action === 'save' && !candidate) return;
      const next = await requestPhoto(access, action === 'save' ? { action, image: candidate! } : { action });
      setResult(next);
      invalidateProfilePhotos();
      setCandidate(null);
      setConfirmingRemove(false);
      setOutcome({ error: false, key: action === 'remove' ? 'Profile photo removed.' : action === 'skip' ? 'You can add a photo later in Account.' : 'Profile photo saved.' });
    } catch (cause) {
      setOutcome({ error: true, key: problem(cause, action === 'choose') });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return <Card>
    <Heading level={2}>{t('Profile photo')}</Heading>
    {invitation ? <>
      <Body>{t('Help workers recognize you by adding a photo for this campaign. This is optional.')}</Body>
      <Button label={t('Open photo settings')} disabled={busy} busy={busy} onPress={() => router.push('/account')} />
      <Button label={t('Not now')} variant="quiet" disabled={busy} busy={busy} onPress={() => void run('skip')} />
    </> : readFailed ? <>
      <Notice>{t('Your photo could not load. Check your connection and try again.')}</Notice>
      <Button label={t('Try again')} onPress={() => setAttempt((n) => n + 1)} />
    </> : !result ? <Body muted>{t('Loading photo…')}</Body> : <>
      <Body>{t('Only people who can already see your name in this campaign can see your photo. Other campaigns keep their own photos.')}</Body>
      <Body muted>{t('Choose a photo up to {limit} MB and crop it to a square. The cropped photo must be under {size} MB.', { limit: PICKED_PHOTO_MB, size: CROPPED_PHOTO_MB })}</Body>
      {candidate ? <Image source={{ uri: PHOTO_PREFIX + candidate }} accessibilityRole="image" accessibilityLabel={t('Photo preview')}
        style={{ width: 156, height: 156, alignSelf: 'center', borderRadius: 78 }} /> : null}
      {candidate ? <Button label={t('Save photo')} busy={busy} disabled={busy} onPress={() => void run('save')} /> : null}
      <Button label={candidate ? t('Choose another photo') : result.photo ? t('Replace photo') : t('Add photo')}
        variant="secondary" busy={busy} disabled={busy} onPress={() => void run('choose')} />
      {candidate ? <Button label={t('Cancel')} variant="quiet" busy={busy} disabled={busy} onPress={() => { setCandidate(null); setOutcome(null); }} />
        : result.photo && !confirmingRemove ? <Button label={t('Remove photo')} variant="destructive" busy={busy} disabled={busy} onPress={() => { setConfirmingRemove(true); setOutcome(null); }} />
          : result.photo ? <View accessibilityRole="none" style={{ gap: spacing.sm }}>
            <Body>{t('Remove the photo for this campaign? People will see your initials instead.')}</Body>
            <Button label={busy ? t('Removing…') : t('Remove photo now')} variant="danger" busy={busy} disabled={busy} onPress={() => void run('remove')} />
            <Button label={t('Keep photo')} variant="secondary" disabled={busy} disabledReason={t('Removing…')} onPress={() => setConfirmingRemove(false)} />
          </View> : null}
    </>}
    {outcome?.error ? <Notice>{t(outcome.key)}</Notice> : outcome ? <Body>{t(outcome.key)}</Body> : null}
  </Card>;
}
