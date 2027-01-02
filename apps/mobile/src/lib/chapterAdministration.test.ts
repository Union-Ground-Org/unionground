import { describe, expect, it } from 'vitest';
import { chapterMembershipCopy, chapterMembershipRoleLabels, chapterOfficeLabels } from './chapterAdministrationCopy';
import { LIVE_STAFF_DESK_NAMES, LIVE_STAFF_ROLE_LABELS, STAFF_HAT_FUNCTIONS } from './hatFunctions';
import { nativeCatalogLabel } from './nativeUiCopy';
import nativeUiSpanishCatalogue from './nativeUiSpanish.json';

import {
  bindingVerificationRequest,
  canAdministerChapterMemberships,
  canVerifyChapterLifecycle,
  chapterConnectionIsVerifiable,
  chapterConnectionProviderLine,
  chapterMembershipTargetReady,
  classifyMembershipFailure,
  completionStillCurrent,
  connectionVerificationRequest,
  describeMembershipOutcome,
  DIRECTORY_MAX_PAGES,
  directoryPageWasTruncated,
  directoryReadIsCurrent,
  enterpriseControlsCopy,
  isPlannedChapterCapability,
  loadMoreIsContinuation,
  MOBILE_CHAPTER_ROLES,
  membershipRpcFailure,
  mergeDirectoryPages,
  normalizeAdminScope,
  normalizeChapterUnits,
  verifiableConnectionChapter,
  normalizeDirectoryCursor,
  normalizeDirectoryMembers,
  retainedMemberSelection,
  VERIFICATION_NOTE_LIMIT,
} from './chapterAdministration';

describe('native administrator scope', () => {
  it('keeps explicit own-chapter unit choices without selecting a default', () => {
    expect(normalizeChapterUnits(null, 'ch')).toEqual([]);
    expect(normalizeChapterUnits([null, 1, {}, { id: '', name: 'Missing id', chapterId: 'ch' }, { id: 'u', name: '', chapterId: 'ch' }, { id: 'other', name: 'Foreign', chapterId: 'foreign' }, { id: 'default', name: 'Harbor', chapterId: 'ch', isDefault: true }], 'ch')).toEqual([{ id: 'default', name: 'Harbor' }]);
  });
  it('names and explains the chapter-scoped vp access level', () => {
    expect(chapterMembershipCopy.en.roleNames.vp).toBe('Campaign chair');
    expect(chapterMembershipCopy.en.roleBoundary).toContain('every unit, campaign-wide notices and campaign settings');
    expect(chapterMembershipCopy.en.unscopedVpLabel).toBe('Campaign chair');
  });
  it('names a campaign or organization vp grant Campaign chair, once (standards 2.3)', () => {
    expect(chapterMembershipRoleLabels({ roles: ['steward', 'vp'], chapterRoles: ['vp'], organizationRoles: [] })).toEqual(['Committee', 'Campaign chair']);
    expect(chapterMembershipRoleLabels({ roles: ['vp'], chapterRoles: [], organizationRoles: ['vp'] })).toEqual(['Campaign chair']);
    expect(chapterMembershipRoleLabels({ roles: ['vp', 'vp'], chapterRoles: ['vp'], organizationRoles: ['vp'] })).toEqual(['Campaign chair']);
    expect(chapterMembershipRoleLabels({ roles: ['vp'] })).toEqual(['Campaign chair']);
    expect(chapterMembershipRoleLabels({ roles: [] })).toEqual([]);
  });
  it('names the campaign offices a person holds, in both languages', () => {
    expect(chapterOfficeLabels({ offices: ['secretary', 'records', 'treasurer'] }, 'en')).toEqual(['Secretary', 'Records only', 'Treasurer']);
    expect(chapterOfficeLabels({ offices: ['secretary'] }, 'es')).toEqual(['Secretario/a']);
    expect(chapterOfficeLabels({}, 'en')).toEqual([]);
  });

  it('names each role with its one name, never a bare Campaign lead', () => {
    expect(chapterMembershipRoleLabels({ roles: ['member', 'steward', 'coordinator', 'advisor', 'admin', 'vp'] }))
      .toEqual(['Worker', 'Committee', 'Campaign lead', 'Advisor', 'Admin', 'Campaign chair']);
    expect(nativeCatalogLabel('es', chapterMembershipRoleLabels({ roles: ['vp'] })[0]!)).toBe('Presidencia de campaña');
  });
  it('keeps the scope and the campaigns the RPC actually answered with', () => {
    expect(normalizeAdminScope({
      scope: 'organization',
      chapterId: null,
      canCreateChapter: true,
      chapters: [
        { id: 'harborview', name: 'Harborview Care United' },
        { id: 'springfield', name: 'Harborview Care Springfield' },
      ],
    })).toEqual({
      scope: 'organization',
      chapterID: null,
      chapters: [
        { id: 'harborview', name: 'Harborview Care United' },
        { id: 'springfield', name: 'Harborview Care Springfield' },
      ],
    });
  });

  it('reports a campaign administrator as campaign scope rather than widening them', () => {
    const scope = normalizeAdminScope({ scope: 'chapter', chapterId: 'harborview', chapters: [{ id: 'harborview', name: 'Harborview Care United' }] });
    expect(scope?.scope).toBe('chapter');
    expect(scope?.chapterID).toBe('harborview');
  });

  it('refuses a payload that does not name a scope and a campaign list', () => {
    expect(normalizeAdminScope(null)).toBeNull();
    expect(normalizeAdminScope({ scope: 'organization' })).toBeNull();
    expect(normalizeAdminScope({ scope: 'everything', chapters: [] })).toBeNull();
  });

  it('drops a campaign row with no identity instead of rendering a nameless target', () => {
    expect(normalizeAdminScope({ scope: 'organization', chapters: [{ name: 'Nameless' }, { id: 'harborview' }] })?.chapters)
      .toEqual([{ id: 'harborview', name: 'harborview' }]);
  });
});

describe('native worker directory', () => {
  it('maps the directory page and keeps every role the server names', () => {
    expect(normalizeDirectoryMembers({
      items: [{
        userId: '11111111-1111-4111-8111-111111111111',
        fullName: 'Ada Ramos',
        chapterId: 'harborview',
        chapterName: 'Harborview Care United',
        roles: ['steward', 'secretary', 'records', '', 7, 'admin', 'admin'],
      }],
      nextCursor: null,
    })).toEqual([{
      userID: '11111111-1111-4111-8111-111111111111',
      fullName: 'Ada Ramos',
      chapterID: 'harborview',
      chapterName: 'Harborview Care United',
      roles: ['steward', 'secretary', 'records', 'admin'],
    }]);
  });

  it('drops a row with no identity rather than offering an unnamed target', () => {
    expect(normalizeDirectoryMembers({ items: [{ fullName: 'No id' }, { userId: 'x' }] })).toEqual([]);
  });

  it('answers with no workers when the payload is not a directory page', () => {
    expect(normalizeDirectoryMembers(null)).toEqual([]);
    expect(normalizeDirectoryMembers([])).toEqual([]);
  });
});

describe('native chapter-administration authorization', () => {
  it('opens membership administration to a campaign or organization administrator only', () => {
    expect(canAdministerChapterMemberships(['admin'], [])).toBe(true);
    expect(canAdministerChapterMemberships([], ['admin'])).toBe(true);
    expect(canAdministerChapterMemberships(['steward', 'vp'], ['vp'])).toBe(false);
    expect(canAdministerChapterMemberships([], [])).toBe(false);
  });

  // The verification RPCs are granted to the service role alone and the
  // portal boundary admits an organization-wide administrator only.
  it('keeps verification off a campaign administrator’s screen', () => {
    expect(canVerifyChapterLifecycle(['admin'])).toBe(true);
    expect(canVerifyChapterLifecycle(['vp'])).toBe(false);
    expect(canVerifyChapterLifecycle([])).toBe(false);
  });

  it('requires both a person and a campaign before any audited action', () => {
    expect(chapterMembershipTargetReady('user', 'harborview')).toBe(true);
    expect(chapterMembershipTargetReady('', 'harborview')).toBe(false);
    expect(chapterMembershipTargetReady('user', '')).toBe(false);
  });

  it('reads the cursor as the signal that the page was cut, and nothing else as one', () => {
    expect(directoryPageWasTruncated({ items: [], nextCursor: { name: 'Ada', id: 'user-1' } })).toBe(true);
    expect(directoryPageWasTruncated({ items: [], nextCursor: null })).toBe(false);
    expect(directoryPageWasTruncated({ items: [] })).toBe(false);
    expect(directoryPageWasTruncated(null)).toBe(false);
    expect(directoryPageWasTruncated([])).toBe(false);
  });

  it('clears the chosen person when a new directory page no longer holds them', () => {
    const members = normalizeDirectoryMembers({ items: [{ userId: 'a', fullName: 'Ada' }] });
    expect(retainedMemberSelection(members, 'a')).toBe('a');
    expect(retainedMemberSelection(members, 'b')).toBe('');
  });
});

describe('native verification requests', () => {
  it('builds the exact binding decision the portal boundary accepts', () => {
    expect(bindingVerificationRequest({ chapterID: 'harborview', unionOrgID: 'org-1', verified: true, publicNote: '  Reviewed  ' }))
      .toEqual({ action: 'verify-binding', chapterId: 'harborview', unionOrgId: 'org-1', verified: true, publicNote: 'Reviewed' });
  });

  it('records a rejection as a decision, not as a missing approval', () => {
    expect(bindingVerificationRequest({ chapterID: 'harborview', unionOrgID: 'org-1', verified: false })?.verified).toBe(false);
  });

  it('refuses a binding decision with no campaign, no organization, or an over-long note', () => {
    expect(bindingVerificationRequest({ chapterID: '', unionOrgID: 'org-1', verified: true })).toBeNull();
    expect(bindingVerificationRequest({ chapterID: 'harborview', unionOrgID: '', verified: true })).toBeNull();
    expect(bindingVerificationRequest({
      chapterID: 'harborview', unionOrgID: 'org-1', verified: true, publicNote: 'x'.repeat(VERIFICATION_NOTE_LIMIT + 1),
    })).toBeNull();
  });

  it('builds the exact connection outcome the portal boundary accepts', () => {
    expect(connectionVerificationRequest({ chapterID: 'harborview', capability: 'sms', status: 'active', publicMessage: ' Live ' }))
      .toEqual({ action: 'verify-connection', chapterId: 'harborview', capability: 'sms', status: 'active', publicMessage: 'Live' });
  });

  it('refuses a status the database does not define', () => {
    expect(connectionVerificationRequest({ chapterID: 'harborview', capability: 'sms', status: 'configuring' })).toBeNull();
    expect(connectionVerificationRequest({ chapterID: 'harborview', capability: '', status: 'active' })).toBeNull();
  });

  // #8641: the readiness row is the server's current chapter,
  // which another session can switch, while the phone still shows the chapter
  // it loaded. A decision names the row's chapter, and only while they agree.
  it('records a connection decision only against the readiness row’s own campaign, while it is the one shown', () => {
    expect(verifiableConnectionChapter('harborview', 'harborview')).toBe('harborview');
    expect(verifiableConnectionChapter('springfield', 'harborview')).toBeNull();
    expect(verifiableConnectionChapter(null, 'harborview')).toBeNull();
    expect(verifiableConnectionChapter(undefined, 'harborview')).toBeNull();
    expect(verifiableConnectionChapter('harborview', null)).toBeNull();
    expect(verifiableConnectionChapter('', '')).toBeNull();
  });
});

describe('which campaign connections may be certified', () => {
  // Notion and enterprise SSO/SCIM ship planned: the request control is
  // withheld for them, so the verification control must be withheld too.
  // Otherwise an operator can mark a system that does not exist "active".
  it('never offers verification for a capability that ships planned', () => {
    expect(isPlannedChapterCapability('enterprise')).toBe(true);
    expect(isPlannedChapterCapability('sms')).toBe(false);
    for (const status of ['configuring', 'active', 'error', 'disabled']) {
      expect(chapterConnectionIsVerifiable('enterprise', status)).toBe(false);
    }
  });

  // REQ-UG-NATIVE-CHAPTER-ADMIN-NAMES-SINGLE-SIGN-ON-AFTER-RELEASE-20261113
  // (#8611): Enterprise controls names single sign-on only once the sign-in
  // options read says it is released (services/ssoRelease.test.tsx covers
  // the read's fail-closed states); otherwise it names directory sync alone.
  // REQ-UG-HOLD-DIRECTORY-SYNC-WITH-SINGLE-SIGN-ON-20261117 (#9037):
  // directory sync (SCIM) is held too and is named only once its own read
  // says it is released; with both held the card names neither.
  it('names single sign-on and directory sync on Enterprise controls only once each read says it is released', () => {
    const named = /\bSSO\b|single[\s-]*sign|\bSCIM\b|directory[\s-]*sync/i;
    expect(enterpriseControlsCopy(false, false)).toBe('An organization Admin manages these settings for the whole organization on the website. You can still sign in with your existing email and password.');
    expect(enterpriseControlsCopy(false, false)).not.toMatch(named);
    expect(enterpriseControlsCopy(false, true)).toBe('An organization Admin sets up directory sync on the website for the whole organization. You can still sign in with your existing email and password.');
    expect(enterpriseControlsCopy(false, true)).not.toMatch(/\bSSO\b|single[\s-]*sign/i);
    expect(enterpriseControlsCopy(true, false)).toBe('An organization Admin sets up single sign-on on the website for the whole organization. You can still sign in with your existing email and password.');
    expect(enterpriseControlsCopy(true, false)).not.toMatch(/\bSCIM\b|directory[\s-]*sync/i);
    expect(enterpriseControlsCopy(true, true)).toBe('An organization Admin sets up single sign-on and directory sync on the website for the whole organization. You can still sign in with your existing email and password.');
  });

  it('offers verification only once a shipped capability has been requested', () => {
    expect(chapterConnectionIsVerifiable('sms', 'configuring')).toBe(true);
    expect(chapterConnectionIsVerifiable('calendar_google', 'active')).toBe(true);
    expect(chapterConnectionIsVerifiable('cba', 'error')).toBe(true);
    expect(chapterConnectionIsVerifiable('cba', 'disabled')).toBe(true);
    expect(chapterConnectionIsVerifiable('sms', 'unset')).toBe(false);
  });

  it('names the chapter-owned provider, and says plainly when the request named none', () => {
    expect(chapterConnectionProviderLine('  Twilio · +1 508 555 0143  '))
      .toBe('Provider for your campaign: Twilio · +1 508 555 0143');
    expect(chapterConnectionProviderLine('   ')).toContain('This request does not name a provider.');
    expect(chapterConnectionProviderLine('')).toContain('This request does not name a provider.');
  });
});

describe('directory paging', () => {
  const member = (userID: string, fullName = 'Ada Ramos') => ({ userID, fullName, chapterID: 'c', chapterName: 'C', roles: [] });

  it('reads the cursor pair the RPC hands back, and nothing incomplete', () => {
    expect(normalizeDirectoryCursor({ items: [], nextCursor: { name: 'Ada Ramos', id: 'user-25' } })).toEqual({ name: 'Ada Ramos', id: 'user-25' });
    for (const bad of [null, {}, { nextCursor: null }, { nextCursor: { name: 'x' } }, { nextCursor: { id: 'y' } }, { nextCursor: 'str' }, []]) {
      expect(normalizeDirectoryCursor(bad)).toBeNull();
    }
  });

  it('appends the next page without moving anyone who was already listed', () => {
    const merged = mergeDirectoryPages([member('1'), member('2')], [member('2'), member('3')]);
    expect(merged.map((row) => row.userID)).toEqual(['1', '2', '3']);
    expect(mergeDirectoryPages([], [])).toEqual([]);
    expect(DIRECTORY_MAX_PAGES).toBe(10);
  });
});

describe('membership outcomes the screen announces', () => {
  const copy = {
    membershipGranted: (name: string) => `granted ${name}`,
    membershipRevoked: (name: string) => `revoked ${name}`,
    roleGranted: (name: string) => `role on ${name}`,
    roleRevoked: (name: string) => `role off ${name}`,
    membershipError: 'refused membership',
    roleError: 'refused role',
    regionalRepRevokeRefused: 'refused regional rep revoke',
    membershipUnconfirmed: (name: string) => `unconfirmed membership ${name}`,
    roleUnconfirmed: (name: string) => `unconfirmed role ${name}`,
    staleDirectory: 'stale',
    searchError: 'search failed',
    directoryLimit: 'limit',
    refreshFailed: 'could not re-read',
  };

  it('names the person in every success and every unconfirmed outcome, and keeps refusals as errors', () => {
    expect(describeMembershipOutcome('granted', copy, 'Ada')).toEqual({ tone: 'notice', text: 'granted Ada' });
    expect(describeMembershipOutcome('revoked', copy, 'Ada')).toEqual({ tone: 'notice', text: 'revoked Ada' });
    expect(describeMembershipOutcome('role-granted', copy, 'Ada')).toEqual({ tone: 'notice', text: 'role on Ada' });
    expect(describeMembershipOutcome('role-revoked', copy, 'Ada')).toEqual({ tone: 'notice', text: 'role off Ada' });
    expect(describeMembershipOutcome('refused-membership', copy, 'Ada')).toEqual({ tone: 'error', text: 'refused membership' });
    expect(describeMembershipOutcome('refused-role', copy, 'Ada')).toEqual({ tone: 'error', text: 'refused role' });
    expect(describeMembershipOutcome('unconfirmed-membership', copy, 'Ada')).toEqual({ tone: 'error', text: 'unconfirmed membership Ada' });
    expect(describeMembershipOutcome('unconfirmed-role', copy, 'Ada')).toEqual({ tone: 'error', text: 'unconfirmed role Ada' });
    expect(describeMembershipOutcome('stale', copy, '')).toEqual({ tone: 'error', text: 'stale' });
    expect(describeMembershipOutcome('search-error', copy, '')).toEqual({ tone: 'error', text: 'search failed' });
    expect(describeMembershipOutcome('refresh-failed', copy, 'Ada')).toEqual({ tone: 'error', text: 'could not re-read' });
    expect(describeMembershipOutcome('directory-limit', copy, '')).toEqual({ tone: 'notice', text: 'limit' });
  });

  it('tells a database refusal from a transport failure whose outcome is unknown', () => {
    expect(membershipRpcFailure({ code: '42501' }, 'membership-grant-refused').message).toBe('membership-grant-refused');
    expect(membershipRpcFailure({ code: 'PGRST301' }, 'chapter-role-refused').message).toBe('chapter-role-refused');
    expect(membershipRpcFailure({ code: '' }, 'membership-grant-refused').message).toBe('membership-outcome-unconfirmed');
    expect(membershipRpcFailure({}, 'membership-grant-refused').message).toBe('membership-outcome-unconfirmed');
    expect(membershipRpcFailure(null, 'membership-grant-refused').message).toBe('membership-outcome-unconfirmed');
    expect(classifyMembershipFailure(new Error('membership-grant-refused'))).toBe('refused');
  });

  // A membership or role change whose answer only copies the
  // writer's marker may have landed, so it is unconfirmed (the directory is
  // re-read), never announced as refused.
  it('treats an error that only copies the writer marker as unconfirmed', () => {
    expect(classifyMembershipFailure({ code: '', message: 'The account changed before this was sent.', details: 'writer_session_changed', hint: null })).toBe('unconfirmed');
    expect(classifyMembershipFailure(Object.assign(new Error('The account changed before this was sent.'), { details: 'writer_session_changed' }))).toBe('unconfirmed');
    expect(classifyMembershipFailure(attachBusinessRpcProvenance(new WriterSessionChanged(), 502))).toBe('unconfirmed');
  });

  it('announces a completion only for the target it was started for, on a screen still present', () => {
    const startedFor = { userID: 'u1', chapterID: 'c1' };
    expect(completionStillCurrent({ startedFor, current: { userID: 'u1', chapterID: 'c1' }, mounted: true })).toBe(true);
    expect(completionStillCurrent({ startedFor, current: { userID: 'u2', chapterID: 'c1' }, mounted: true })).toBe(false);
    expect(completionStillCurrent({ startedFor, current: { userID: 'u1', chapterID: 'c2' }, mounted: true })).toBe(false);
    expect(completionStillCurrent({ startedFor, current: { userID: 'u1', chapterID: 'c1' }, mounted: false })).toBe(false);
  });
});

describe('result sets belong to the query that was searched', () => {
  it('lets Load more continue only the submitted query with its own cursor', () => {
    const cursor = { name: 'Ada Ramos', id: 'user-25' };
    expect(loadMoreIsContinuation({ draft: 'Ada', submitted: 'Ada', cursor })).toBe(true);
    expect(loadMoreIsContinuation({ draft: '  Ada ', submitted: 'Ada', cursor })).toBe(true);
    // Edited before Load more: Beatrice must not continue Ada's cursor.
    expect(loadMoreIsContinuation({ draft: 'Beatrice', submitted: 'Ada', cursor })).toBe(false);
    expect(loadMoreIsContinuation({ draft: 'Ada', submitted: null, cursor })).toBe(false);
    expect(loadMoreIsContinuation({ draft: 'Ada', submitted: 'Ada', cursor: null })).toBe(false);
  });

  it('installs a read only if no newer read started while it was in flight', () => {
    expect(directoryReadIsCurrent({ startedSequence: 3, currentSequence: 3 })).toBe(true);
    // Edited and re-searched during the request: the older read is dropped.
    expect(directoryReadIsCurrent({ startedSequence: 3, currentSequence: 4 })).toBe(false);
  });
});
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { attachBusinessRpcProvenance } from '../services/businessWriters';

// #12816 (ios-admin-241): "The choice permanently replaces earlier whole-chapter
// coverage" sat over every unit picker, before any choice. The line over the
// picker only asks for a unit; the warning shows only beside kept
// whole-chapter coverage, the one case it describes.
describe('the committee member unit picker lines', () => {
  it.each<'en' | 'es'>(['en', 'es'])('asks for a unit and keeps the permanent warning apart (%s)', (language) => {
    const copy = chapterMembershipCopy[language];
    expect(copy.unitHelp).not.toMatch(/permanent/i);
    expect(copy.unitReplaces).toMatch(language === 'en' ? /permanently replaces/ : /reemplaza de forma permanente/);
  });

  it('renders the warning only with the kept whole-chapter coverage', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../features/ChapterMembershipsScreen.tsx', import.meta.url), 'utf8');
    expect(source).toContain('{unitResult.legacy && <><Body>{copy.legacyCoverage}</Body><Body muted>{copy.unitReplaces}</Body></>}');
    expect(source.match(/copy\.unitReplaces/g)).toHaveLength(1);
  });
});

// Standards 2.3, role names (record #14646
// area 1): every role has one name in English and one in Spanish, and no role
// label map or menu on the phones names a bare Coordinator. A role name is
// written as its title everywhere, with its capital inside a sentence too, and
// every Spanish role name with a feminine form takes one inclusive "/a" form
// (Miembro and Representante regional have one form).
const ROLE_NAMES: Readonly<Record<string, readonly [string, string]>> = {
  steward: ['Committee', 'miembro del comité'],
  coordinator: ['Campaign lead', 'Líder de campaña'],
  regional_rep: ['Regional rep', 'Representante regional'],
  advisor: ['Advisor', 'Asesor/a'],
  admin: ['Admin', 'Administrador/a'],
  vp: ['Campaign chair', 'Presidencia de campaña'],
};
// A staff role name in lower case in English running text.
const LOWER_CASE_ROLE = /\b(?:committee members?|campaign leads?|regional reps?|advisors?|admins?|presidents?)\b/u;
// A Spanish role name without its inclusive form, or in lower case.
const SPANISH_ROLE_WITHOUT_TITLE = /(?<!\p{L})(?:[Dd]elegad[oa]s?|[Aa]sesor(?:a|es|as)?|[Aa]dministrador(?:a|es|as)?|[Pp]resident[ea]s?|[Cc]oordinador(?:a|es|as)?)(?![\p{L}/])|(?<!\p{L})(?:delegado|asesor|administrador|presidente|coordinador)(?:es)?\/as?|(?<!\p{L})representantes? regional|(?<!\p{L})personas? (?:coordinadoras?|delegadas?)(?!\p{L})/u;
// Catalogue entries the phones match against text the server writes (stored
// notifications, shared support guidance): renaming them here would stop the
// match, so they change with the server copy, not in the phone catalogue.
// Page and conversation names that contain a role word but are not a role
// name stay too, and the two bare Coordinator keys are record 14826's label maps.
const SERVER_WRITTEN_OR_NOT_A_ROLE = new Set([
  ' Open Forms to read the committee\'s note.',
  ' — returned by your committee member for changes. Open Forms to read the note.',
  ' — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.',
  "A worker just asked for the committee's support. Open the Committee desk to respond.",
  "A worker needs the committee's support",
  'New message from your committee member',
  'This update is for the committee schedule.',
  'Answer private worker conversations as Campaign committee.',
  'Campaign committee',
  'Workspace admin',
  'Loading campaign admin',
  'On the website, open Workspace admin and look for Needs your attention.',
  'Campaign lead',
  'coordinator',
  // The website's own wording, which these phone entries keep word for word
  // (the parity tests compare them); they change with the website pass.
  'Your campaign\'s admins and committee members have had no activity for {months} months. You can claim campaign admin to restore local leadership.',
  'Any committee member',
  'Claim campaign admin',
  'Guide can\'t send that question as written. Ask it as a general question about your contract or about using Union Ground, such as \"How do I open an issue?\", with no names, no numbers except a date, an article or a count of hours or days, and no personal health, discipline or immigration details. Or try one of the suggested questions, or ask a committee member.',
  'Practice a committee member request',
  'Request a committee member',
  // #14897: "asesoras" here is the verb ("the groups you advise"), not the role.
  'That region is outside the regions you advise. Choose one of yours, or one below it. Nothing changed.',
]);
const saysBareCoordinator = (text: string): boolean => /\bcoordinat(?:or|ors)\b|\bcoordinador(?:a|es|as)?\b(?!\/a de quejas| de quejas)|\bcoordinador(?:es)?\/as?\b(?! de quejas)/iu
  .test(text.replace(/\bgrievance campaign leads?\b/giu, ''));

// Stored notifications in Spanish are matched by these entries' Spanish text,
// which the server writes: they change with the server copy.
const SERVER_WRITTEN_SPANISH = new Set([
  'activity.appointment.steward.reminder.body',
  'activity.cosign.approved.body',
  'activity.governance.claim_granted.title',
  'activity.governance.claim_granted.{chapter}.body',
  'activity.governance.claim_granted_admins.{chapter}.body',
  'activity.governance.claim_rejected.{chapter}.body',
  'activity.governance.claim_submitted.{chapter}.{hours}.body',
  'activity.member_support.steward_changed.title',
  'activity.security.mfa_enrolled.body',
]);

describe('role names (standards 2.3)', () => {

  // A sentence is reworded so the "/a" title stands without a gendered
  // article or adjective; "organization administrator" is "organization
  // Admin"; and the Spanish desk names.
  const SLASHED_WORDS = /(?<!\p{L})(?:el\/la|al\/a la|del\/de la|un\/a|los\/as|ningún\/a|este\/a|ese\/a|esos\/as|otro\/a|otros\/as|nuevo\/a|todos\/as)(?!\p{L})|(?<!\p{L})(?!Delegad|Administrad|Coordinad|Asesor|President|Tesorer)\p{L}+(?:o\/a|os\/as)(?!\p{L})/iu;
  it('finds a slashed article or adjective, so the guard can fail', () => {
    for (const text of ['el/la miembro del comité', 'un/a Administrador/a', 'miembro del comité asignado/a', 'los/as miembros del comité', 'el/la líder de campaña', 'otros/as Coordinadores/as']) expect(SLASHED_WORDS.test(text), text).toBe(true);
    for (const text of ['el comité', 'quien sea Administrador/a', 'Asuntos sin miembro del comité', 'Tesorero/a', 'miembros del comité']) expect(SLASHED_WORDS.test(text), text).toBe(false);
  });

  it('lets each Spanish role title stand without a slashed article or adjective (1C)', () => {
    const catalogue = nativeUiSpanishCatalogue as Record<string, string>;
    expect(Object.entries(catalogue).filter(([, value]) => SLASHED_WORDS.test(value)).map(([key]) => key)).toEqual([]);
  });

  it('names the organization and campaign Admin as a title in English (3A)', () => {
    const catalogue = nativeUiSpanishCatalogue as Record<string, string>;
    expect(Object.keys(catalogue).filter((key) => !SERVER_WRITTEN_OR_NOT_A_ROLE.has(key) && /\b(?:organization|chapter) administrators?\b/u.test(key))).toEqual([]);
  });

  // #15061 (standards 2.3): "administrator" on its own names the Admin
  // role and is written Admin. Phone copy that writes it in a sentence ("your
  // administrator", "the administrator's ...") fails here, in the catalogue keys
  // and in the string literals of the phone source.
  const ROLE_ADMINISTRATOR = /\b(?:your|the|an|a|organization[’']s|chapter)\s+administrator(?:[’']s|s)?\b/iu;
  // The legal documents keep their counsel-reviewed wording. One literal in
  // peerConversations' ROLE_TITLE_WORDS is a title people type, matched and
  // never shown.
  const LEGAL_TEXT = new Set(['lib/legalDocuments.ts', 'lib/legalInstrumentText.ts']);
  const TYPED_TITLES = new Set(['src/lib/peerConversations.ts: campaign administrator']);
  // This edition's own sign-in screen speaks to people without an account, and
  // the fictional preview's administrator is the employer's.
  const GUIDE_PAUSED = /paused by an administrator/u;
  const OTHER_ADMINISTRATORS = new Set(['src/components/EmailAuthScreen.tsx', 'src/data/preview.ts']);
  it('finds a sentence that names the Admin role "administrator", so the guard below can fail', () => {
    for (const text of ['Your organization’s administrator can add you to one.', 'Checking your administrator scope', 'the administrator’s current two-step policy read.', "your organization's administrators cannot verify it."]) expect(ROLE_ADMINISTRATOR.test(text), text).toBe(true);
    for (const text of ['Your organization’s Admin can add you to one.', 'Administrator', 'administration', 'alcance de administración']) expect(ROLE_ADMINISTRATOR.test(text), text).toBe(false);
  });

  it('writes Admin, not a bare administrator, in phone copy (#15061)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const mobile = new URL('../../', import.meta.url);
    const files = ['src', 'app'].flatMap((dir) => (readdirSync(new URL(`${dir}/`, mobile), { recursive: true }) as string[])
      .map((file) => `${dir}/${file.split('\\').join('/')}`))
      .filter((file) => /\.(?:ts|tsx)$/u.test(file) && !/\.test\.tsx?$/u.test(file) && !file.startsWith('src/testing/')
        && !LEGAL_TEXT.has(file.replace(/^src\//u, '')));
    const hits: string[] = [];
    for (const file of files) {
      if (OTHER_ADMINISTRATORS.has(file)) continue;
      const lines = readFileSync(new URL(file, mobile), 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/^\s*(?:\/\/|\*|\/\*)/u.test(line)) return;
        for (const [, , literal] of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/gu)) {
          // Read the literal as the screen shows it: organization\'s is organization's.
          const text = (literal ?? '').replace(/\\(.)/gu, '$1');
          if (ROLE_ADMINISTRATOR.test(text) && !TYPED_TITLES.has(`${file}: ${text}`)) hits.push(`${file}:${index + 1}: ${text.slice(0, 80)}`);
        }
      });
    }
    expect(hits).toEqual([]);
    const catalogue = nativeUiSpanishCatalogue as Record<string, string>;
    expect(Object.keys(catalogue).filter((key) => !SERVER_WRITTEN_OR_NOT_A_ROLE.has(key) && !GUIDE_PAUSED.test(key) && ROLE_ADMINISTRATOR.test(key))).toEqual([]);
  });

  it('names no bare Campaign lead in the role label maps and the staff menus, in either language', () => {
    const roleLabels = chapterMembershipRoleLabels({ roles: ['member', 'steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp'], organizationRoles: ['vp'] });
    const labels = [
      ...Object.values(LIVE_STAFF_ROLE_LABELS),
      ...roleLabels,
      ...Object.values(chapterMembershipCopy.en.roleNames),
      ...Object.values(STAFF_HAT_FUNCTIONS).flatMap((items) => items.map((item) => item.label)),
    ];
    const offenders = [
      ...labels.filter(saysBareCoordinator),
      ...labels.map((label) => nativeCatalogLabel('es', label)).filter(saysBareCoordinator),
      ...Object.values(chapterMembershipCopy.es.roleNames).filter(saysBareCoordinator),
    ];
    expect(offenders).toEqual([]);
  });
});
