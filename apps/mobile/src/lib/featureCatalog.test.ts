import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { deriveLiveStaffRoles, narrowLiveStaffRoles, type LiveStaffRoles } from './hatFunctions';
import { type FeatureKey, FEATURE_KEYS, FORM_TEMPLATES, canOpenFeature, canOpenPreviewFeature, featurePath, featureTitle, isFeatureKey, isStaffDeskFeatureKey, isStaffOnlyFeatureKey } from './featureCatalog';
import { featureGroupsForRoles, LIVE_STAFF_DESK_LINES, MEMBER_HAT_FUNCTIONS, MEMBER_WORK_WIDGETS, STAFF_HAT_FUNCTIONS, workItemsForRoles } from './hatFunctions';
import { PREVIEW_NOW, previewBallotCardState, previewBallotIsOpen, previewDeskFor, previewWorkDayDiff, previewWorkIsOverdue } from '../data/preview';
import { functionsForHat, workItemsForHat } from './hatFunctions';

describe('standalone feature destinations', () => {
  it('keeps every desktop worker destination inside the app', () => {
    expect(FEATURE_KEYS).toContain('voting');
    expect(FEATURE_KEYS).toContain('forms');
    expect(FEATURE_KEYS).toContain('tasks');
    expect(FEATURE_KEYS).toContain('pay');
    expect(FEATURE_KEYS).toContain('organizer');
    // Dues belong to an existing union and do not ship.
    expect(FEATURE_KEYS as readonly string[]).not.toContain('dues');
    expect(FEATURE_KEYS).toContain('integrations');
    expect(FEATURE_KEYS).toContain('operations');
    expect(FEATURE_KEYS).toContain('organization-groups');
    expect(FEATURE_KEYS).toContain('chapter-health');
    expect(isFeatureKey('voting')).toBe(true);
    expect(isFeatureKey('browser')).toBe(false);
    expect(FORM_TEMPLATES).toHaveLength(7);
  });

  // Chapter-membership administration must match grant/revoke/set_member_chapter_role:
  // an organization administrator anywhere in the organization, a chapter
  // administrator inside their own chapter, and nobody else.
  it('opens chapter-membership administration exactly where the membership RPCs authorize it', () => {
    expect(canOpenFeature('authenticated', 'chapter-memberships', ['admin'], [])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-memberships', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-memberships', [], ['vp'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-memberships', ['steward'], [])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-memberships', [], [])).toBe(false);
    expect(canOpenFeature('signedOut', 'chapter-memberships', ['admin'], ['admin'])).toBe(false);
    expect(canOpenPreviewFeature('chapter-memberships', 'admin')).toBe(true);
    expect(canOpenPreviewFeature('chapter-memberships', 'vp')).toBe(false);
    expect(canOpenPreviewFeature('chapter-memberships', 'member')).toBe(false);
  });

  // The binding and connection decisions are granted to an organization-wide
  // administrator alone (verify_chapter_union_org_binding and
  // verify_chapter_connection_setup are service-role RPCs behind an
  // organization-scope check). Both destinations that carry them must open
  // for an organization administrator who holds no duplicate chapter
  // assignment, or the only authorized reviewer is locked out of the decision.
  it('opens the destinations that carry a verification decision to an organization-scoped administrator', () => {
    expect(canOpenFeature('authenticated', 'admin', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'partners', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-memberships', [], ['admin'])).toBe(true);
    // Scope widens for the Admin hat (and the coordinator's Case queue, #9098);
    // every other staff tool and desk still needs the hat's own chapter assignment.
    expect(canOpenFeature('authenticated', 'partners', [], ['steward'])).toBe(false);
    // #14922: an organization-wide President opens Partners for the agreement
    // requests the server admits them to; no other organization hat but the Admin does.
    expect(canOpenFeature('authenticated', 'partners', [], ['vp'])).toBe(true);
    expect(canOpenFeature('authenticated', 'partners', [], ['advisor'])).toBe(false);
    expect(canOpenFeature('authenticated', 'steward', [], ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'coordinator', [], ['coordinator'])).toBe(true);
    expect(canOpenFeature('authenticated', 'tasks', [], ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'events-desk', [], ['admin'])).toBe(false);
  });

  it('authorizes live worker features and scopes live staff desks to database roles', () => {
    expect(canOpenFeature('authenticated', 'voting')).toBe(true);
    expect(canOpenFeature('authenticated', 'admin')).toBe(false);
    expect(canOpenFeature('authenticated', 'admin', ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'admin', ['admin', 'steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'admin', ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'tasks')).toBe(false);
    expect(canOpenFeature('authenticated', 'tasks', ['steward'])).toBe(true);
    expect(canOpenFeature('signedOut', 'forms')).toBe(false);
    expect(canOpenFeature('authenticated', 'integrations', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'integrations', ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'operations', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'operations', [], ['vp'])).toBe(false);
    expect(canOpenFeature('authenticated', 'organization-groups', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'organization-groups', ['admin'], [])).toBe(false);
    expect(canOpenFeature('authenticated', 'organization-groups', [], ['vp'])).toBe(false);
    expect(canOpenFeature('authenticated', 'organization-groups', [], ['admin', 'steward'])).toBe(false);
    expect(canOpenFeature('signedOut', 'organization-groups', [], ['admin'])).toBe(false);
    expect(isStaffOnlyFeatureKey('organization-groups')).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-health', ['advisor'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-health', ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-health', ['vp'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-health', ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-health', ['advisor', 'admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-health', [], ['advisor'])).toBe(true);
    expect(canOpenFeature('authenticated', 'tasks', [], ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'analytics', ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'analytics', [], ['admin'])).toBe(true);
    expect(canOpenFeature('authenticated', 'partners')).toBe(false);
    expect(canOpenFeature('authenticated', 'partners', ['advisor'])).toBe(true);
    expect(canOpenFeature('authenticated', 'partners', ['advisor', 'steward'])).toBe(false);
    expect(isStaffDeskFeatureKey('admin')).toBe(true);
    expect(isStaffDeskFeatureKey('voting')).toBe(false);
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    expect(featureScreen).toContain('canOpenFeature(mode, featureKey, chapterRoles, organizationRoles)');
    expect(featureScreen).toContain('queueAnnouncement(copy.confirmAnnouncement(action))');
    const handshakeScreen = featureScreen.slice(
      featureScreen.indexOf('function LivePartnersFeature()'),
      featureScreen.indexOf('function LiveHealthFeature'),
    );
    expect(handshakeScreen.indexOf('confirming?.item.id === item.id')).toBeGreaterThan(handshakeScreen.indexOf('(items ?? []).map'));
    expect(handshakeScreen).toMatch(/<View accessibilityRole="alert">\s*<Heading level=\{3\}>\{confirming\.action/u);
    // The question holds the request's title: the queue says it, no live region.
    expect(handshakeScreen).not.toContain('accessibilityLiveRegion="assertive"');
    expect(featureScreen).toContain('accessibilityRole="radiogroup"');
    expect(featureScreen).toContain('accessibilityState={{ selected: attentionLevel === level }}');
    // #12780: the score history fits its card (the latest twelve points share
    // its width), with month names under the bars and the years in one range line.
    expect(featureScreen).toContain("sparkBar: { width: '70%', maxWidth: 18");
    expect(featureScreen).toContain('chapter.trend.slice(-HEALTH_TREND_POINTS)');
    expect(featureScreen).toContain("accessibilityLabel={chapterText(t('Campaign health score history'))}");
    expect(featureScreen).toContain("day.toLocaleDateString(locale, { month: 'short' })");
    expect(featureScreen).toContain("t('Measurements from {from} to {to}', { from, to })");
    // #12818: each history bar names its score in ink; meters and bars keep the one green (2.11: one measure, one colour).
    expect(featureScreen).toContain('<Text style={[styles.sparkValue, { color: theme.foreground }]}>{point.score}</Text><View style={[styles.sparkBar, { height: Math.max(10, point.score), backgroundColor: theme.primary }]} />');
    expect(featureScreen).not.toContain('healthBandColor');
    expect(featureScreen).toContain('recordMobileHealthSnapshot(writer, selectedChapterID, snapshotDate, drivers)');
    expect(featureScreen).toContain('Record measurement');
    expect(featureScreen).toContain('Correct latest measurement');
    expect(featureScreen).toContain('Measured date, year month day');
    expect(featureScreen).toContain("editable={snapshotMode !== 'correct'}");
    expect(featureScreen).toContain('chapter.databaseDate');
    expect(featureScreen).toContain('saving replaces them and records the change under your name.');
    expect(featureScreen).toContain('function openCoaching(nextChapterID: string)');
    // #9240 pull request C: the held coaching entry opens fresh, at support.
    expect(featureScreen).toContain("const COACHING_EMPTY: CoachingDraft = { chapter: null, summary: '', nextAction: '', attentionLevel: 'support' };");
    expect(featureScreen).toContain('coaching.set(() => ({ ...COACHING_EMPTY, chapter: nextChapterID }));');
    expect(featureScreen).toContain('onPress={() => openCoaching(chapter.chapterId)}');
    expect(featureScreen).toContain('onPress={cancelCoaching}');
  });

  it('scopes the one-on-one desk to the Committee hat in every mode', () => {
    expect(FEATURE_KEYS).toContain('steward-appointments');
    expect(featurePath('steward-appointments')).toBe('/feature/steward-appointments');
    expect(canOpenPreviewFeature('steward-appointments', 'steward')).toBe(true);
    expect(canOpenPreviewFeature('steward-appointments', 'member')).toBe(false);
    expect(canOpenPreviewFeature('steward-appointments', 'admin')).toBe(false);
    expect(canOpenFeature('authenticated', 'steward-appointments')).toBe(false);
    expect(canOpenFeature('authenticated', 'steward-appointments', ['steward'])).toBe(true);
    expect(canOpenFeature('authenticated', 'steward-appointments', [], ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'steward-appointments', ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'steward-appointments', ['steward', 'admin'])).toBe(false);
    expect(canOpenFeature('signedOut', 'steward-appointments')).toBe(false);
    expect(isStaffOnlyFeatureKey('steward-appointments')).toBe(true);
    expect(isStaffOnlyFeatureKey('appointments')).toBe(false);
    // Routing: the One-on-ones row's href resolves to its own feature key,
    // never to the Committee desk ('steward') whose evidence loader reads
    // member_cases.
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    expect(featureScreen).toContain("'rights', 'steward-appointments'].includes(featureKey)) return <LiveLivedInScreen");
  });

  it('scopes the four committee member desk sections to the committee member hat in every mode', () => {
    const keys: readonly ('steward-caseload' | 'steward-requests' | 'steward-forms' | 'steward-broadcasts')[] = ['steward-caseload', 'steward-requests', 'steward-forms', 'steward-broadcasts'];
    for (const key of keys) {
      expect(FEATURE_KEYS).toContain(key);
      expect(featurePath(key)).toBe(`/feature/${key}`);
      expect(canOpenPreviewFeature(key, 'steward')).toBe(true);
      expect(canOpenPreviewFeature(key, 'member')).toBe(false);
      expect(canOpenPreviewFeature(key, 'admin')).toBe(false);
      expect(canOpenFeature('authenticated', key)).toBe(false);
      expect(canOpenFeature('authenticated', key, ['steward'])).toBe(true);
      expect(canOpenFeature('authenticated', key, [], ['steward'])).toBe(false);
      expect(canOpenFeature('authenticated', key, ['admin'])).toBe(false);
      expect(canOpenFeature('authenticated', key, ['steward', 'admin'])).toBe(false);
      expect(canOpenFeature('signedOut', key)).toBe(false);
      expect(isStaffOnlyFeatureKey(key)).toBe(true);
    }
  });

  it('offers the Organizer the shared tools the server reads to that role, and no other', () => {
    const shared: FeatureKey[] = ['tasks', 'events-desk', 'campaigns', 'partners', 'analytics', 'organization-map'];
    const open = ['tasks', 'events-desk'];
    for (const key of shared) {
      expect(canOpenFeature('authenticated', key, ['organizer'], ['organizer']), key).toBe(open.includes(key));
      expect(canOpenPreviewFeature(key, 'organizer'), key).toBe(open.includes(key));
      expect(canOpenFeature('authenticated', key, ['steward'], ['steward']), key).toBe(true);
    }
    for (const items of [functionsForHat('organizer'), workItemsForRoles(['organizer'], []), workItemsForRoles(['organizer'], ['organizer'])]) {
      const paths = items.map((item) => item.href);
      expect(shared.filter((key) => paths.includes(featurePath(key)))).toEqual(open);
    }
  });

  it('admits only a campaign lead to the notice desk and keeps invitations separate', () => {
    const sections: FeatureKey[] = ['coordinator-cases'];
    for (const key of sections) {
      expect(canOpenFeature('authenticated', key, ['coordinator'])).toBe(true);
      expect(canOpenFeature('authenticated', key, [], ['coordinator'])).toBe(true);
      expect(canOpenFeature('authenticated', key, ['steward'])).toBe(false);
      expect(isStaffOnlyFeatureKey(key)).toBe(true);
    }
    expect(canOpenFeature('authenticated', 'chapter-notices', ['coordinator'])).toBe(true);
    expect(canOpenFeature('authenticated', 'chapter-notices', [], ['coordinator'])).toBe(false);
    expect(canOpenFeature('authenticated', 'chapter-invitations', ['coordinator'])).toBe(false);
  });

  it('scopes coordinator-people to the campaign lead hat at campaign or organization scope', () => {
    expect(FEATURE_KEYS).toContain('coordinator-people');
    expect(featurePath('coordinator-people')).toBe('/feature/coordinator-people');
    expect(canOpenFeature('authenticated', 'coordinator-people')).toBe(false);
    expect(canOpenFeature('authenticated', 'coordinator-people', ['coordinator'])).toBe(true);
    expect(canOpenFeature('authenticated', 'coordinator-people', [], ['coordinator'])).toBe(true);
    expect(canOpenFeature('authenticated', 'coordinator-people', ['admin'])).toBe(false);
    expect(canOpenFeature('authenticated', 'coordinator-people', ['steward'])).toBe(false);
    expect(canOpenFeature('authenticated', 'coordinator-people', ['coordinator', 'admin'])).toBe(false);
    expect(canOpenFeature('signedOut', 'coordinator-people')).toBe(false);
    expect(isStaffOnlyFeatureKey('coordinator-people')).toBe(true);
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    expect(featureScreen).toContain('selectedPublishedChapterCoord');
    expect(featureScreen).toContain('selectedPublishedOrgCoord');
    expect(featureScreen).toContain('const peopleScope = JSON.stringify([');
    expect(featureScreen).toContain('<CoordinatorPeopleScreen key={peopleScope} />');
  });

  it('fails ambiguous live staff identities closed across route-adjacent consumers', () => {
    const appProvider = readFileSync(fileURLToPath(new URL('../state/AppProvider.tsx', import.meta.url)), 'utf8');
    const caseDetail = readFileSync(fileURLToPath(new URL('../../app/issue/[id].tsx', import.meta.url)), 'utf8');
    const shareIntake = readFileSync(fileURLToPath(new URL('../../app/share-intake.tsx', import.meta.url)), 'utf8');
    const memberSupport = readFileSync(fileURLToPath(new URL('../features/MemberSupportScreen.tsx', import.meta.url)), 'utf8');
    const qaScreen = readFileSync(fileURLToPath(new URL('../features/mi1/Mi1QaFeatureScreen.tsx', import.meta.url)), 'utf8');
    const messages = readFileSync(fileURLToPath(new URL('../../app/messages.tsx', import.meta.url)), 'utf8');

    expect(caseDetail).toContain("const liveStaffHat = mode === 'authenticated' ? explicitLiveStaffHat(authorizedRoles) : null;");
    expect(caseDetail).toContain("const coordinatorAccess = liveStaffHat === 'coordinator';");
    expect(caseDetail).not.toContain("authorizedRoles.includes('coordinator')");
    expect(shareIntake).toContain("const liveStaffHat = mode === 'authenticated' ? explicitLiveStaffHat(authorizedRoles) : null;");
    expect(shareIntake).toContain("coordinatorAccess: liveStaffHat === 'coordinator'");
    expect(shareIntake).toContain('staffTaskAccess: liveStaffHat ? isStaffTaskAttachmentRole([liveStaffHat]) : false');
    expect(shareIntake).not.toContain('isStaffTaskAttachmentRole(authorizedRoles)');
    expect(memberSupport).toContain("canInitiateMemberHandoff(selectedHat === 'member' ? [] : [selectedHat])");
    expect(memberSupport).not.toContain('canInitiateMemberHandoff(organizationRoles)');
    expect(messages).toContain("mode === 'authenticated' ? explicitLiveStaffHat(authorizedRoles) : null");
    expect(messages).toContain('{staffBriefingHat ? (');
    expect(messages).not.toContain('{authorizedRoles.length > 0 ? (');
    expect(appProvider).toContain('return staffConfirmed ? scope : null');
    expect(appProvider).toContain('return null;');
    expect(appProvider).toContain('const staffScopeAvailable = organizationStaffScope !== null');
    expect(deriveLiveStaffRoles({ mode: 'authenticated', previewRoles: [], organizationStaffScope: null })).toEqual({
      organizationRoles: [], chapterRoles: [], authorizedRoles: [],
    });
    expect(appProvider).toContain('organizationStaffScope?.organizationID ?? selectedMembership?.organizationID ?? null');
    expect(appProvider).toContain("import { deriveLiveStaffRoles, narrowLiveStaffRoles, selectableLiveStaffRoles, type WidgetLayout } from '../lib/hatFunctions'");
    expect(appProvider).toContain('const liveStaffRoles = deriveLiveStaffRoles({');
    expect(appProvider).not.toContain('organizationStaffScope?.roles ?? selectedMembership?.organizationRoles');
    expect(appProvider).not.toContain('...(selectedMembership?.chapterRoles ?? [])');
    expect(memberSupport).toContain('chapterRoles,');
    expect(memberSupport).not.toContain('chapterRoles: selectedMembership?.chapterRoles');
    expect(qaScreen).toContain('chapterRoles,');
    expect(qaScreen).not.toContain('chapterRoles: selectedMembership?.chapterRoles');
    const switchChapter = appProvider.slice(
      appProvider.indexOf('const switchChapter = useCallback'),
      appProvider.indexOf('const setChapterPinned = useCallback'),
    );
    expect(switchChapter.indexOf('setOrganizationStaffScope(null)')).toBeGreaterThan(-1);
    expect(switchChapter.indexOf('setOrganizationStaffScope(null)')).toBeLessThan(switchChapter.indexOf('setChapterMemberships'));
  });

  it('keeps the selected live leadership destination title above the shared health portfolio', () => {
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    expect(featureScreen).toContain("if (featureKey === 'chapter-health' || featureKey === 'advisor' || featureKey === 'vp')");
    expect(featureScreen).toContain('<LiveHealthFeature title={title} homeChapterFirst=');
    expect(featureScreen).toContain("if (featureKey === 'chapters') return <ChaptersFeature chapterLabel={chapterLabel} chaptersLabel={chaptersLabel} />;");
    expect(featureScreen).not.toContain("featureKey === 'chapters' || featureKey === 'advisor'");
    expect(featureScreen).toContain('function LiveHealthFeature({ title, homeChapterFirst');
    expect(featureScreen).toContain('<Heading>{catalogLabel(title)}</Heading>');
  });

  it('titles every Workspace admin connection by its name, once, never by its raw capability key', () => {
    // UX-UNIONGROUND-NATIVE-CHAPTER-ADMIN-SHOWS-RAW-CAPABILITY-KEYS-20261109
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    const services = readFileSync(fileURLToPath(new URL('../services/supabase.ts', import.meta.url)), 'utf8');
    const labelSource = featureScreen.slice(featureScreen.indexOf('function connectionLabel'), featureScreen.indexOf('function connectionReadinessCopy'));
    const titles: Record<string, string> = Object.fromEntries([...labelSource.matchAll(/(\w+): '([^']+)'/g)].map((match) => [match[1], match[2]]));
    expect(titles).toEqual({
      sms: 'SMS delivery',
      calendar_google: 'Google free/busy',
      calendar_microsoft: 'Microsoft free/busy',
      cba: 'Campaign reference library',
      enterprise: 'Enterprise controls',
    });
    for (const [capability, title] of Object.entries(titles)) {
      expect(title.toLocaleLowerCase()).not.toBe(capability.replaceAll('_', ' '));
      expect(title).not.toContain('_');
    }
    // Admin lists each connection once: the readiness rows are not repeated as
    // SETUP records headed by the key, and its own screen (#8630) lists no
    // records above Optional connections.
    // #8630 retired the generic evidence loader with its last key.
    expect(services).not.toContain('loadMobileFeatureEvidence');
    expect(services).not.toContain("String(row.capability).replaceAll('_', ' ')");
    const adminScreen = featureScreen.slice(featureScreen.indexOf('function ChapterAdminScreen('), featureScreen.indexOf('function connectionLabel'));
    expect(featureScreen).toContain("if (featureKey === 'admin') return <ChapterAdminScreen title={title} authorizedRoles={authorizedRoles} chapterLabel={chapterLabel} />;");
    expect(adminScreen).toContain('const capabilityLabel = t(connectionLabel(capability));');
    expect(adminScreen).toContain('<Heading level={3}>{capabilityLabel}</Heading>');
    // #8641: verification names the readiness row's own
    // chapter, only while it is the one this phone shows, never the cached one.
    expect(adminScreen).toContain('const verifyChapter = verifiableConnectionChapter(connection?.chapterID, chapterID);');
    expect(adminScreen).toContain('<ChapterConnectionVerification chapterID={verifyChapter}');
    expect(adminScreen).not.toContain('<ChapterConnectionVerification chapterID={chapterID}');
    expect(adminScreen).toContain("{connections.some((entry) => entry.chapterID !== chapterID) ? (");
    // #8641: when another session switched the chapter back
    // before the press, the membership refresh sees no change and reloads
    // nothing, so Refresh chapter re-reads the rows itself.
    expect(adminScreen).toMatch(/async function refreshChapter\(\) \{[\s\S]*?await refreshChapterMemberships\(\);[\s\S]*?await readConnections\(\);/);
    expect(adminScreen).toContain("busy={refreshingChapter} onPress={() => { void refreshChapter(); }}");
    expect(featureScreen).toContain("const CHAPTER_ADMIN_CAPABILITIES: ChapterAdminCapability[] = ['sms', 'calendar_google', 'calendar_microsoft', 'cba', 'enterprise'];");
    // The Home desk card says what the screen offers.
    expect(LIVE_STAFF_DESK_LINES.admin).toBe('See your campaign\'s connected services and their setup.');
  });

  it('names single sign-on on a Campaign admin connection card only through the released read', () => {
    // BUG-UG-NATIVE-CHAPTER-ADMIN-NAMES-HELD-SINGLE-SIGN-ON-20261113
    // (#8607): single sign-on is held for its release day. Every string the
    // card draws (its title, its text, its buttons and any accessibility
    // label) is read from the screen's own source, comments excluded. Once it
    // is released the card names it again, and only through
    // enterpriseControlsCopy keyed on the sign-in options read (#8611).
    const path = fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url));
    const text = readFileSync(path, 'utf8');
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const cardStart = text.indexOf('{CHAPTER_ADMIN_CAPABILITIES.map((capability) => {');
    const cardEnd = text.indexOf('{connectionNotice ?', cardStart);
    expect(cardStart).toBeGreaterThan(-1);
    expect(cardEnd).toBeGreaterThan(cardStart);
    const drawn: string[] = [];
    const accessibility: string[] = [];
    const visit = (node: ts.Node, inside: boolean) => {
      const within = inside
        || (ts.isFunctionDeclaration(node) && ['connectionLabel', 'connectionReadinessCopy'].includes(node.name?.text ?? ''))
        || (node.getStart(source) >= cardStart && node.getEnd() <= cardEnd);
      if (within && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node))) drawn.push(node.text);
      if (within && ts.isJsxAttribute(node) && /^accessibility/.test(node.name.getText(source))) accessibility.push(node.getText(source));
      ts.forEachChild(node, (child) => visit(child, within));
    };
    visit(source, false);
    expect(text).toContain('const capabilityLabel = t(connectionLabel(capability));');
    expect(text).toContain('<Heading level={3}>{capabilityLabel}</Heading>');
    // While either is held, the Enterprise card keeps its own wording over
    // any server message (ledger 177, #9045; directory sync, #9037).
    expect(text.replace(/\s+/g, ' ')).toContain("<Body muted>{capability === 'enterprise' && !(ssoReleased && scimReleased) ? chapterText(t(enterpriseControlsCopy(ssoReleased, scimReleased))) : publicMessage || chapterText(t(connectionReadinessCopy(capability, ssoReleased, scimReleased)))}</Body>");
    expect(text.match(/connectionReadinessCopy\(/g)).toHaveLength(2);
    // The argument the card draws its text with is the released read, never a fixed answer.
    expect(text).toContain('const ssoReleased = useSsoReleased();');
    expect(text.match(/ssoReleased/g)).toHaveLength(6);
    // Directory sync (SCIM) is held with single sign-on (#9037): the same, through its own read.
    expect(text).toContain('const scimReleased = useScimReleased();');
    expect(text.match(/scimReleased/g)).toHaveLength(6);
    expect(text).toContain("function connectionReadinessCopy(capability: MobileConnectionReadiness['capability'], ssoReleased: boolean, scimReleased: boolean): NativeUiKey {");
    expect(text).toContain("if (capability === 'enterprise') return enterpriseControlsCopy(ssoReleased, scimReleased);");
    expect(text.match(/enterpriseControlsCopy\(/g)).toHaveLength(2);
    expect(drawn).toContain('Enterprise controls');
    for (const value of [...drawn, ...accessibility]) expect(value).not.toMatch(/\bSSO\b|single[\s-]*sign|\bSCIM\b|directory[\s-]*sync/i);
  });

  it('wraps the campaign health score and measure names instead of clipping them at large text', () => {
    // A11Y-UG-NATIVE-CHAPTER-HEALTH-SCORE-CLIPPED-AT-LARGEST-TEXT-20261109
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    const health = featureScreen.slice(featureScreen.indexOf('function LiveHealthFeature'), featureScreen.indexOf('</Screen>', featureScreen.indexOf('function LiveHealthFeature')));
    // The score sits beside the chapter name only while both fit; otherwise it
    // wraps below the name, never past the card edge.
    expect(health).toContain('<View style={styles.healthSummaryRow}><View style={styles.healthSummaryTitle}>');
    expect(health).not.toContain('<View style={styles.workChipRow}><View><Text style={[styles.eyebrow');
    expect(featureScreen).toContain("healthSummaryRow: { flexDirection: 'row', flexWrap: 'wrap',");
    expect(featureScreen).toContain('healthSummaryTitle: { flexShrink: 1 },');
    // A measure name is never squeezed into a fixed column. The label sits above its meter with the value at
    // the right of the label line, and the meter takes the full width.
    expect(health).toContain('<View style={styles.driverHead}>');
    expect(featureScreen).toContain('driverRow: { gap: 4 },');
    expect(featureScreen).toContain("driverHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',");
    expect(featureScreen).toContain('driverLabel: { flex: 1,');
    expect(featureScreen).not.toMatch(/driverLabel: \{ width:/);
    expect(featureScreen).toContain('driverTrack: { height: 8,');
    expect(featureScreen).toContain('driverValue: { minWidth: 28,');
  });

  it('opens the coaching form under the campaign actions with visible labels and moves focus to it', () => {
    // UX-UG-NATIVE-CHAPTER-HEALTH-COACHING-FORM-OPENS-OFF-SCREEN-UNLABELLED-20261109
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    const health = featureScreen.slice(featureScreen.indexOf('function LiveHealthFeature'), featureScreen.indexOf('</Screen>', featureScreen.indexOf('function LiveHealthFeature')));
    // The form follows the action buttons directly, before the chapter's
    // coaching history, never after it.
    const actions = health.indexOf("<Button label={t('Add coaching entry')}");
    const form = health.indexOf('{coachingChapter === chapter.chapterId ? <View {...coachingReveal.block} style={styles.coachingForm}>');
    const history = health.indexOf('{chapter.coaching.map((note)');
    expect(actions).toBeGreaterThan(-1);
    expect(form).toBeGreaterThan(actions);
    expect(history).toBeGreaterThan(form);
    expect(health.slice(actions, form)).not.toContain('chapter.coaching.map');
    // Every field retains its label while typing. The summary reads the same
    // limit guidance shown next to the field.
    const formSource = health.slice(form, history);
    expect(formSource).toContain(">{t('Coaching summary')}</Text>");
    expect(formSource).toContain("<Body muted>{coachingSummaryHint}</Body>");
    expect(formSource).toContain("accessibilityHint={coachingSummaryHint}");
    expect(formSource).toContain(">{t('Next authorized action (optional)')}</Text>");
    expect(formSource).toContain(">{t('Attention level')}</Text>");
    expect(formSource).not.toContain('placeholder=');
    expect(formSource).toContain("disabled={busy || coaching.pending === 'sending' || summary.trim().length < COACHING_SUMMARY_MIN}");
    expect(featureScreen).toContain('const COACHING_SUMMARY_MIN = 8;');
    // Focus moves to the first field on open and back to the button on Cancel.
    expect(formSource).toContain("<TextInput {...coachingSummaryReveal} ref={attachCoachingSummary} accessibilityLabel={t('Coaching summary')}");
    expect(health).toContain('moveAccessibilityFocus(coachingSummaryRef.current);');
    expect(health).toContain('moveAccessibilityFocus(coachingButtonRefs.current.get(returnTo));');
    expect(health).toContain('returnFocusToCoachingButton(coachingChapter);\n    closeCoaching();');
    // #13874 area 14: Cancel is System B's tertiary and, held by the save, says it waits for it.
    expect(formSource).toContain("<Button label={t('Cancel')} variant=\"quiet\" disabled={busy || coaching.pending === 'sending'} disabledReason={t('Wait for the current action to finish.')} onPress={cancelCoaching} />");
    expect(health).toContain('focusRef={(node) => { if (node) coachingButtonRefs.current.set(chapter.chapterId, node);');
    expect(featureScreen).toContain("AccessibilityInfo.sendAccessibilityEvent(node, 'focus')");
  });

  it('lets anyone check a vote receipt without revealing the vote', () => {
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    expect(featureScreen).toContain('Verify a receipt');
    expect(featureScreen).toContain('Verification never shows how the vote was cast.');
    expect(featureScreen).not.toContain('selected.slice');
    expect(featureScreen).toMatch(/if \(featureKey === 'voting'\) return <LiveVotingFeature\b/);
    expect(featureScreen).toContain('submitMobileBallotVote(writer, ballot.id, choice)');
    expect(featureScreen).toContain('<Body muted>{t(BALLOT_FINAL_HINT)}</Body>');
  });

  it('closes preview votes against the preview clock, not status or the device clock', () => {
    expect(PREVIEW_NOW).toBe('2026-08-13T12:00:00.000Z');
    const member = previewDeskFor('member');
    const budget = member.ballots.find((item) => item.id === 'ballot-2026')!;
    const pulse = member.ballots.find((item) => item.id === 'pulse-new-members')!;
    const contract = member.ballots.find((item) => item.id === 'ballot-2025')!;
    expect(budget.closesAt).toBe('2026-07-21T19:59:00-04:00');
    expect(pulse.closesAt).toBe('2026-07-24T19:59:00-04:00');
    expect(budget.status).toBe('closed');
    expect(pulse.status).toBe('closed');
    expect(contract.status).toBe('closed');
    expect(previewBallotIsOpen(budget)).toBe(false);
    expect(previewBallotIsOpen(pulse)).toBe(false);
    expect(previewBallotIsOpen({ ...budget, status: 'open' })).toBe(false);
    expect(previewBallotIsOpen({ status: 'open', closesAt: '2026-08-20T19:59:00-04:00' })).toBe(true);
    expect(previewBallotIsOpen({ status: 'closed', closesAt: '2026-08-20T19:59:00-04:00' })).toBe(true);
    expect(previewBallotIsOpen(budget, '2026-07-20T12:00:00.000Z')).toBe(true);

    expect(previewBallotCardState(budget)).toEqual({
      open: false,
      label: 'Closed',
      options: [],
      canCast: false,
    });
    expect(previewBallotCardState(pulse)).toEqual({
      open: false,
      label: 'Closed',
      options: [],
      canCast: false,
    });
    expect(previewBallotCardState({ ...budget, status: 'open' }).label).toBe('Closed');
    const future = previewBallotCardState({ status: 'closed', closesAt: '2026-08-20T19:59:00-04:00' });
    expect(future).toEqual({
      open: true,
      label: 'Open vote',
      options: ['Yes', 'No', 'Abstain'],
      canCast: true,
    });
    expect(previewBallotCardState(budget, '2026-07-20T12:00:00.000Z').label).toBe('Open vote');

    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    const liveCard = featureScreen.slice(
      featureScreen.indexOf('function LiveBallotCard('),
      featureScreen.indexOf('function UnbuiltFeatureScreen('),
    );
    expect(liveCard).not.toContain('previewBallotCardState');
    expect(liveCard).not.toContain('previewBallotIsOpen');
    expect(liveCard).toContain('ballot.closed');
  });

  it('pins chapter-work overdue against the preview clock, never the device clock', () => {
    expect(PREVIEW_NOW).toBe('2026-08-13T12:00:00.000Z');
    expect(previewWorkDayDiff('2026-08-10')).toBe(-3);
    expect(previewWorkDayDiff('2026-08-13')).toBe(0);
    expect(previewWorkDayDiff('2026-08-21')).toBe(8);
    expect(previewWorkDayDiff('2026-09-05')).toBe(23);
    const tasks = previewDeskFor('steward').chapterWork?.tasks ?? [];
    const byKey = Object.fromEntries(tasks.map((task) => [task.taskKey, task]));
    expect(byKey['HBV-4']?.dueDate).toBe('2026-08-10');
    expect(byKey['HBV-3']?.dueDate).toBe('2026-08-21');
    expect(byKey['HBV-6']?.dueDate).toBe('2026-09-05');
    expect(byKey['HBV-2']?.dueDate).toBeNull();
    expect(previewWorkIsOverdue(byKey['HBV-4']!)).toBe(true);
    expect(previewWorkIsOverdue(byKey['HBV-3']!)).toBe(false);
    expect(previewWorkIsOverdue(byKey['HBV-6']!)).toBe(false);
    expect(previewWorkIsOverdue(byKey['HBV-2']!)).toBe(false);
    expect(previewWorkIsOverdue({ ...byKey['HBV-4']!, status: 'done' })).toBe(false);
    expect(tasks.filter((task) => previewWorkIsOverdue(task)).map((task) => task.taskKey)).toEqual(['HBV-4']);
    expect(previewWorkDayDiff('2026-08-10', '2026-08-10T12:00:00.000Z')).toBe(0);
  });

  it('keeps live activation and campaign partner calls aligned with their RPC boundaries', () => {
    const service = readFileSync(fileURLToPath(new URL('../services/supabase.ts', import.meta.url)), 'utf8');
    expect(service).toContain('p_capability: capability, p_provider_label: providerLabel');
    expect(service).not.toContain('p_capability: capability, p_public_message:');
    expect(service).toContain("if (row.chapter_id === currentChapterID) return []");
    expect(service).toContain('organizationByChapter.get(row.chapter_id)');
  });

  it('keeps later-track mobile designs informational instead of exposing dead actions', () => {
    const featureScreen = ['../features/FeatureScreen.tsx', '../features/LiveAppointmentsFeature.tsx']
      .map((path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'))
      .join('\n');
    const accountScreen = readFileSync(fileURLToPath(new URL('../../app/(tabs)/account.tsx', import.meta.url)), 'utf8');
    // The planned set is now one shared list, and it withholds the audited
    // verification control as well as the request button: a planned
    // capability must be unmarkable, not merely unrequestable.
    expect(featureScreen).toContain('const planned = isPlannedChapterCapability(capability)');
    expect(featureScreen).toContain('chapterConnectionIsVerifiable(capability, status)');
    expect(featureScreen).not.toContain("['configuring', 'active', 'error', 'disabled'].includes(status)");
    expect(featureScreen).toContain('chapterConnectionProviderLine(connection.providerLabel');
    expect(featureScreen).toContain('Expanded booking');
    expect(featureScreen).toContain('Multi-attendee scheduling and additional meeting formats are not active.');
    // Batch C copy register 24: the internal "Preview continuity · planned"
    // note is gone from Account.
    expect(accountScreen).not.toContain('Preview continuity');
  });

  it('points left-card and work-widget links at in-app feature routes', () => {
    const hrefs = [...MEMBER_HAT_FUNCTIONS, ...MEMBER_WORK_WIDGETS, ...workItemsForHat('steward'), ...functionsForHat('admin')]
      .map((item) => item.href);
    expect(hrefs.every((href) => !href.includes('sibling-saas.example'))).toBe(true);
    expect(hrefs.some((href) => href === featurePath('voting'))).toBe(true);
    expect(hrefs.some((href) => href === featurePath('forms'))).toBe(true);
    expect(hrefs.some((href) => href === '/messages')).toBe(true);
  });
});

describe('multi-role live staff (BUG-UNIONGROUND-NATIVE-MULTI-ROLE-STAFF-LOCKED-OUT-20261018)', () => {
  const roles: LiveStaffRoles = { organizationRoles: [], chapterRoles: ['admin', 'steward'], authorizedRoles: ['admin', 'steward'] };

  it('opens no staff desk before a role is chosen', () => {
    expect(canOpenFeature('authenticated', 'admin', roles.chapterRoles, roles.organizationRoles)).toBe(false);
    expect(canOpenFeature('authenticated', 'steward', roles.chapterRoles, roles.organizationRoles)).toBe(false);
  });

  it('opens the chosen role\'s desk and refuses the other role\'s desk', () => {
    const steward = narrowLiveStaffRoles(roles, 'steward');
    expect(canOpenFeature('authenticated', 'steward', steward.chapterRoles, steward.organizationRoles)).toBe(true);
    expect(canOpenFeature('authenticated', 'admin', steward.chapterRoles, steward.organizationRoles)).toBe(false);
    const admin = narrowLiveStaffRoles(roles, 'admin');
    expect(canOpenFeature('authenticated', 'admin', admin.chapterRoles, admin.organizationRoles)).toBe(true);
    expect(canOpenFeature('authenticated', 'steward', admin.chapterRoles, admin.organizationRoles)).toBe(false);
  });

  it('binds the chosen staff role to one Auth session and offers the picker on the integrations refusal', () => {
    const provider = readFileSync(fileURLToPath(new URL('../state/AppProvider.tsx', import.meta.url)), 'utf8');
    const featureScreen = (readFileSync(fileURLToPath(new URL('../features/FeatureScreen.tsx', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url)), 'utf8'));
    const picker = readFileSync(fileURLToPath(new URL('../components/StaffRolePicker.tsx', import.meta.url)), 'utf8');
    expect(provider).toContain('const staffRoleSessionID = session ? sessionIDFromAccessToken(session.access_token) : null;');
    expect(provider).toContain('staffRolePick.sessionID === staffRoleSessionID');
    expect(provider).toContain('{ userID, sessionID: staffRoleSessionID, role }');
    expect(featureScreen).toContain('rolePicker={staffRoleChoices.length > 1}');
    expect(picker).toContain("t('You hold more than one staff role. Working as {role}. Choose another to switch:', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[chosenStaffRole]) })");
    expect(picker).toContain("t('You hold more than one staff role. Choose which one to work as:')");
  });
});

describe('multi-role live staff (BUG-UG-NATIVE-MULTI-ROLE-STAFF-LOCKED-OUT-20261018)', () => {
  const roles: LiveStaffRoles = { organizationRoles: [], chapterRoles: ['admin', 'steward'], authorizedRoles: ['admin', 'steward'] };

  it('opens no staff desk before a role is chosen', () => {
    expect(canOpenFeature('authenticated', 'admin', roles.chapterRoles, roles.organizationRoles)).toBe(false);
    expect(canOpenFeature('authenticated', 'steward', roles.chapterRoles, roles.organizationRoles)).toBe(false);
  });

  it('opens the chosen role\'s desk and refuses the other role\'s desk', () => {
    const steward = narrowLiveStaffRoles(roles, 'steward');
    expect(canOpenFeature('authenticated', 'steward', steward.chapterRoles, steward.organizationRoles)).toBe(true);
    expect(canOpenFeature('authenticated', 'admin', steward.chapterRoles, steward.organizationRoles)).toBe(false);
    const admin = narrowLiveStaffRoles(roles, 'admin');
    expect(canOpenFeature('authenticated', 'admin', admin.chapterRoles, admin.organizationRoles)).toBe(true);
    expect(canOpenFeature('authenticated', 'steward', admin.chapterRoles, admin.organizationRoles)).toBe(false);
  });
});
