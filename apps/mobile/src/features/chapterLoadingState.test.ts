import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UX-UNIONGROUND-AUDIT-APPS-LOADING-STATE-20261207 (#12797), area chapter and
// member pages (android-admin-012, android-coordinator-094, android-steward-152,
// android-steward-143, android-admin-054, android-steward-041): Chapter
// memberships, posted notices, invitations, Member support, appointments and
// the notice composer opened on a bare loading headline. Each now draws the
// shared loading form; a loader inside a section keeps to one skeleton row.
const pages: Record<string, readonly string[]> = {
  'src/features/ChapterMembershipsScreen.tsx': ['<StateMessage loading title={copy.loadingTitle} body={copy.loadingBody} />'],
  'src/features/ChapterNoticesScreen.tsx': ["<StateMessage loading title={t('Loading posted notices')}"],
  'src/features/ChapterInvitationsScreen.tsx': ["<StateMessage loading title={t('Loading invitations')}"],
  'src/features/MemberSupportScreen.tsx': [
    "<StateMessage loading title={t('Loading worker support')}",
    "<StateMessage loading skeletonRows={1} title={t('Loading handoff history')}",
  ],
  'src/features/LiveAppointmentsFeature.tsx': [
    "<StateMessage loading skeletonRows={1} title={t('Loading history')}",
    "<StateMessage loading title={t('Loading one-on-ones')}",
  ],
  'src/features/NoticeComposer.tsx': [
    "<StateMessage loading={audienceStatus === 'loading' && !changedOrganization} title={t('Checking your notice audience…')}",
    "<StateMessage loading skeletonRows={1} title={t('Checking notice audience')}",
  ],
};

describe('campaign and worker pages load with the shared loading form', () => {
  it.each(Object.entries(pages))('%s', (file, sites) => {
    const source = readFileSync(resolve(file), 'utf8');
    for (const site of sites) expect(source).toContain(site);
  });
});
