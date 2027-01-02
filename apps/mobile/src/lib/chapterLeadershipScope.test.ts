import { describe, expect, it } from 'vitest';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { isSessionSignInRefusal, readChapterLeadershipScope } from './chapterLeadershipScope';

describe('readChapterLeadershipScope', () => {
  it('produces an identical fingerprint across reorder, pin, label, timestamp and non-leadership role changes', () => {
    const first = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin', 'steward'], organizationRoles: [] },
        { chapterID: 'chapter-b', organizationID: 'org-1', selected: false, chapterRoles: ['vp'], organizationRoles: [] },
        { chapterID: 'chapter-c', organizationID: 'org-1', selected: false, chapterRoles: ['steward'], organizationRoles: [] },
      ],
    });
    const reordered = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-b', organizationID: 'org-1', selected: false, chapterRoles: ['vp', 'coordinator'], organizationRoles: [] },
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin'], organizationRoles: [] },
      ],
    });

    expect(first.fingerprint).toBe(reordered.fingerprint);
    expect(first.hasOrgWideAccess).toBe(false);
    expect(first.canAccessChapter('chapter-a')).toBe(true);
    expect(first.canAccessChapter('chapter-b')).toBe(true);
    expect(first.canAccessChapter('chapter-c')).toBe(false);
  });

  it('changes fingerprint when a non-selected campaign loses admin/vp, switches admin/vp, or departs', () => {
    const base = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin'], organizationRoles: [] },
        { chapterID: 'chapter-b', organizationID: 'org-1', selected: false, chapterRoles: ['admin'], organizationRoles: [] },
      ],
    });
    const vpOnly = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin'], organizationRoles: [] },
        { chapterID: 'chapter-b', organizationID: 'org-1', selected: false, chapterRoles: ['vp'], organizationRoles: [] },
      ],
    });
    const lostGrant = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin'], organizationRoles: [] },
        { chapterID: 'chapter-b', organizationID: 'org-1', selected: false, chapterRoles: [], organizationRoles: [] },
      ],
    });
    const departed = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: [],
      chapterRoles: ['admin'],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: ['admin'], organizationRoles: [] },
      ],
    });

    expect(vpOnly.fingerprint).not.toBe(base.fingerprint);
    expect(lostGrant.fingerprint).not.toBe(base.fingerprint);
    expect(departed.fingerprint).toBe(lostGrant.fingerprint);
    expect(lostGrant.canAccessChapter('chapter-b')).toBe(false);
    expect(lostGrant.canAccessChapter('chapter-a')).toBe(true);
  });

  it('grants organization-wide access only while both top-level and membership organizationRoles agree, and ignores foreign organizations', () => {
    const orgWide = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: ['admin'],
      chapterRoles: [],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: [], organizationRoles: ['admin'] },
        { chapterID: 'chapter-foreign', organizationID: 'org-2', selected: false, chapterRoles: ['admin'], organizationRoles: ['admin'] },
      ],
    });
    const orgRevokedInMemberships = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: ['admin'],
      chapterRoles: [],
      chapterMemberships: [
        { chapterID: 'chapter-a', organizationID: 'org-1', selected: true, chapterRoles: [], organizationRoles: [] },
      ],
    });

    expect(orgWide.hasOrgAdmin).toBe(true);
    expect(orgWide.hasOrgWideAccess).toBe(true);
    expect(orgWide.canAccessChapter('chapter-non-member')).toBe(true);
    expect(orgWide.grantedChapterIDs.has('chapter-foreign')).toBe(false);

    expect(orgRevokedInMemberships.fingerprint).not.toBe(orgWide.fingerprint);
    expect(orgRevokedInMemberships.hasOrgAdmin).toBe(false);
    expect(orgRevokedInMemberships.hasOrgWideAccess).toBe(false);
    expect(orgRevokedInMemberships.canAccessChapter('chapter-non-member')).toBe(false);
  });

  it('keeps organization admin access when an organization has no campaigns yet', () => {
    const emptyOrg = readChapterLeadershipScope({
      organizationID: 'org-1',
      organizationRoles: ['admin'],
      chapterRoles: [],
      chapterMemberships: [],
    });
    expect(emptyOrg.hasOrgAdmin).toBe(true);
    expect(emptyOrg.hasOrgWideAccess).toBe(true);
  });
});

describe('isSessionSignInRefusal', () => {
  it('recognizes HTTP 401 and PGRST301-303 across direct status, provenance and wrapped causes', () => {
    expect(isSessionSignInRefusal({ status: 401 })).toBe(true);
    expect(isSessionSignInRefusal(attachBusinessRpcProvenance({ code: 'unauthorized', message: 'nope' }, 401))).toBe(true);
    expect(isSessionSignInRefusal({ code: 'PGRST301' })).toBe(true);
    expect(isSessionSignInRefusal({ cause: { sqlState: 'PGRST303' } })).toBe(true);
    expect(isSessionSignInRefusal({ status: 403, code: '42501' })).toBe(false);
    expect(isSessionSignInRefusal(attachBusinessRpcProvenance({ code: '42501', message: 'denied' }, 403))).toBe(false);
  });
});
