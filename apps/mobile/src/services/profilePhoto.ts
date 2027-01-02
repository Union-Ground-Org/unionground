import { withReadDeadline } from '../lib/readDeadline';
import type { useApp } from '../state/AppProvider';

export const PICKED_PHOTO_MB = 10;
export const CROPPED_PHOTO_MB = 1;
export const PHOTO_EDGE = 512;
export const PHOTO_PREFIX = 'data:image/jpeg;base64,';
export type PhotoTarget = { userId: string } | { conversationId: string };
export type PhotoAction = { action: 'read' } & PhotoTarget | { action: 'save'; image: string } | { action: 'remove' | 'skip' };
export type PhotoResult = { photo: string | null; skipped: boolean };
export type PhotoAccess = { viewerId: string; chapterId: string; token: string };
export class PhotoError extends Error {}

export function photoAccess(app: ReturnType<typeof useApp>): PhotoAccess | null {
  const viewerId = app.session?.user.id;
  const token = app.session?.access_token;
  const member = app.dashboard?.member;
  const chapterId = member?.chapterID;
  const selected = app.confirmedMembershipScope?.length === 1 ? app.confirmedMembershipScope[0] : null;
  if (app.mode !== 'authenticated' || !token || !viewerId || viewerId !== member?.id
    || !chapterId || chapterId !== selected?.chapterID || !app.organizationID || app.organizationID !== selected.organizationID
    || !app.staffScopeAvailable || app.sessionRestricted || app.sessionRestrictionPending
    || app.locked || app.privacyCovered || app.assuranceUnavailable || app.signOutBusy
    || app.sharedDemoVisit || app.storeDemo || app.sampleHat) return null;
  return { viewerId, chapterId, token };
}

// Demo accounts practise only.
export function photoPractice(app: ReturnType<typeof useApp>): boolean {
  return app.mode === 'authenticated' && Boolean(app.sharedDemoVisit || app.storeDemo || app.sampleHat);
}

// Pin both identities and the chapter. Never retry against a newer session, and
// never put a photo (or the person it belongs to) in a URL or a persistent cache.
export async function requestPhoto({ viewerId, chapterId, token }: PhotoAccess, action: PhotoAction): Promise<PhotoResult> {
  const { resolvePortalApiOrigin } = await import('../lib/portalApiOrigin');
  const controller = new AbortController();
  try {
    return await withReadDeadline((async () => {
      const response = await fetch(`${resolvePortalApiOrigin()}/api/profile-photo`, {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId, chapterId, ...action }), signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (!result || typeof result !== 'object' || !response.ok || !('ok' in result) || result.ok !== true) {
        throw new PhotoError(result && typeof result === 'object' && 'code' in result && typeof result.code === 'string' ? result.code : 'unavailable');
      }
      if (!('photo' in result) || !('skipped' in result) || typeof result.skipped !== 'boolean'
        || (result.photo !== null && (typeof result.photo !== 'string' || !result.photo.startsWith(PHOTO_PREFIX)
          || !/^[A-Za-z0-9+/]+=*$/u.test(result.photo.slice(PHOTO_PREFIX.length))))
        || (action.action === 'save' && !result.photo) || (action.action === 'remove' && result.photo)
        || (action.action === 'skip' && !result.skipped)) throw new PhotoError('unavailable');
      return { photo: result.photo, skipped: result.skipped };
    })());
  } finally {
    controller.abort();
  }
}
