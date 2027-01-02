// @vitest-environment jsdom
import { contentLanguageLabel } from '../lib/contentLanguage';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { act, createElement as h, Fragment, useEffect, useRef, useState } from 'react';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as native from '../testing/reactNativeStandIn';
import * as ui from '../testing/uiStandIn';

import { BUSINESS_SAVED_STALE } from '../lib/businessWriteContinuation';
import { canOpenFeature, canOpenPreviewFeature, FEATURE_KEYS } from '../lib/featureCatalog';
import { parseAppRoute } from '../lib/routes';
import { nativeUiSpanish, nativeUiText } from '../lib/nativeUiCopy';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { localeFor } from '../../../../src/lib/i18n/format.js';
import {
  canInitiateMemberHandoff,
  readPreviewHandoffs,
  resetPreviewHandoffs,
  searchPreviewHandoffPeople,
  scopePreviewHandoffActions,
  updatePreviewHandoffs,
  type MemberHandoff,
} from './memberSupportHandoffs';
import {
  ALERT_NOT_CONFIRMED,
  ALERT_SENT_UNSHOWN,
  failureNotice,
  isFailureNotice,
  successNotice,
  settleMemberSupportCommit,
  MEMBER_SUPPORT_COMMIT_FAILURE,
} from './memberSupportNotice';
import { URL as NodeURL } from 'node:url';
import { existsSync } from 'node:fs';

const source = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

// The website's English name for a key in one of its English area modules.
// Since record #13590 (standards 2.18) a name the website shares with the one
// function list is read from that list, "key": functionName("<id>"), rather
// than typed, so a typed name is read as typed and a read one is looked up in
// config/function-map.json, the way the website itself resolves it.
const functionListNames = new Map<string, string>(
  (JSON.parse(source('../../../../config/function-map.json')) as { functions: Array<{ id: string; name: string }> }).functions.map((entry) => [entry.id, entry.name]),
);
function webEnglishName(table: string, key: string): string | undefined {
  const match = table.match(new RegExp(`"${key.replaceAll('.', '\\.')}": (?:"([^"]*)"|functionName\\("([a-z0-9-]+)"\\))`));
  if (!match) return undefined;
  return match[1] ?? (match[2] === undefined ? undefined : functionListNames.get(match[2]));
}

describe('worker support native delivery', () => {
  beforeEach(() => resetPreviewHandoffs());

  it('registers one protected Expo destination for preview and authenticated accounts', () => {
    expect(FEATURE_KEYS).toContain('member-support');
    expect(canOpenPreviewFeature('member-support', 'member')).toBe(true);
    expect(canOpenFeature('authenticated', 'member-support')).toBe(true);
    expect(parseAppRoute('unionground://feature/member-support')).toEqual({ kind: 'feature', key: 'member-support' });
    expect(source('./FeatureScreen.tsx')).toContain('<MemberSupportScreen />');
  });

  it('wires every worker and staff operation through the shared RPC adapter', () => {
    const screen = source('./MemberSupportScreen.tsx');
    for (const operation of [
      'saveEmergencyChecklist', 'alertEmergencySteward',
      'resolveEmergencyChecklist',
      'createAccommodation', 'transitionAccommodation',
      'recordHrContact', 'saveHrDirectory',
      'saveOnboardingStep', 'startOnboarding', 'completeOnboardingStep',
      'createMentorshipPair', 'transitionMentorshipPair',
      'addMentorshipNote', 'saveMentorshipGoal',
      'listHandoffs', 'searchHandoffMembers', 'searchHandoffStewards',
      'initiateHandoff', 'acknowledgeHandoff', 'declineHandoff', 'cancelHandoff',
    ]) expect(screen).toContain(`adapter.${operation}`);
    expect(screen).toContain('adapter.load(actor)');
    expect(screen).toContain('{ apiOrigin: mobileConfig.portalBaseUrl, randomUUID: Crypto.randomUUID }');
    expect(screen).toContain('function MentorshipPairCard');
    //  part D: a new pairing sends no start date, so the server starts it
    // on today's Eastern date; the UTC date the screen used to send is
    // tomorrow from 7 PM Eastern.
    expect(screen).toContain('adapter.createMentorshipPair(actor, { mentorUserId, menteeUserId })');
    expect(screen).not.toMatch(/startedOn: new Date\(\)\.toISOString\(\)/u);
    expect(screen).not.toContain('.from(');
    expect(screen).not.toMatch(/service[_-]?role/i);
    expect(screen).not.toMatch(/p_organization_id|organization_id:/);
  });

  // REQ-UG-DEFAULT-NEW-MEMBER-ONBOARDING-PROGRAM-20261006.
  // PHASE-2-WEB-PARITY: the web Worker support view arrives with the web phase.
  const webView = fileURLToPath(new NodeURL('../../../../src/views/MemberSupportView.jsx', import.meta.url));
  it('shows the same starting list as the web, using the local guide name', () => {
    const screen = source('./MemberSupportScreen.tsx');
    const web = source('../../../../src/views/MemberSupportView.jsx');
    const webCopy = web.replace(/\{chapter\}/g, 'campaign');
    expect(screen).not.toContain('No onboarding program');
    expect(screen).toContain("!model.onboardingProgram.some((step) => step.active) ? <><Card><Heading level={3}>{t('Getting started')}</Heading>");
    // Content only: the start button needs one of the organization's own active steps.
    expect(screen).toContain("!model.onboardingPlan && model.onboardingProgram.some((step) => step.active) ? <Button label={t('Start my onboarding plan')}");
    const block = screen.slice(screen.indexOf('const DEFAULT_ONBOARDING_STEPS'), screen.indexOf('];', screen.indexOf('const DEFAULT_ONBOARDING_STEPS')));
    const steps = [...block.matchAll(/\['([^']+)', '([^']+)'\]/g)].map(([, title, description]) => [title, description]);
    expect(steps.map(([title]) => title)).toEqual(['Welcome', 'Finish your profile', 'Meet your committee contact', 'Read the organizing guide']);
    for (const [title, description] of steps) {
      if (description === undefined) throw new Error(`Missing description for onboarding step: ${title}`);
      expect(webCopy).toContain(`["${title}", "${description}"`);
    }
  });

  // Members only receive active steps, so one
  // note is true whether the chapter added none or turned them all off; staff
  // get the web's note, and Start selected member waits for an active step.
  it('treats turned-off steps like the web does', () => {
    const screen = source('./MemberSupportScreen.tsx');
    const web = source('../../../../src/views/MemberSupportView.jsx');
    const webCopy = web.replace(/\{chapter\}/g, 'campaign');
    expect(screen).not.toContain('TURNED_OFF');
    expect(web).not.toContain('turnedOffNote');
    expect(screen).toContain('<Body muted>{catalogLabel(DEFAULT_ONBOARDING_NOTE)}</Body>');
    expect(screen).toContain('disabled={disabled || (!memberUserId || !model.onboardingProgram.some((step) => step.active))}');
    expect(screen).not.toContain('model.onboardingProgram.length === 0');
    expect(screen).toContain("<Heading level={2}>{t('Program and oversight')}</Heading>{model.onboardingProgram.some((step) => step.active) ? null : <Body muted>{catalogLabel(DEFAULT_ONBOARDING_STAFF_NOTE)}</Body>}");
    for (const name of ['DEFAULT_ONBOARDING_NOTE', 'DEFAULT_ONBOARDING_STAFF_NOTE']) {
      const text = screen.match(new RegExp(`const ${name} = '([^']+)'`))?.[1];
      expect(text, name).toBeTruthy();
      expect(webCopy).toContain(`"${text}"`);
    }
  });

  // The steps named Settings and Learn, which the app
  // does not have. Every surface a step names must exist on both platforms.
  it('names only surfaces the app and the web both have', () => {
    const screen = source('./MemberSupportScreen.tsx');
    const block = screen.slice(screen.indexOf('const DEFAULT_ONBOARDING_STEPS'), screen.indexOf('];', screen.indexOf('const DEFAULT_ONBOARDING_STEPS')));
    expect(block).not.toMatch(/profile in Settings|Open Learn|shows who runs your campaign/);
    expect(block).toContain('Settings on the web, Account in the app');
    expect(block).toContain('Find my committee contact on Home');
    expect(source('../../app/(tabs)/home.tsx')).toContain("accessibilityLabel={t(\"Account\")}");
    expect(source('../../app/(tabs)/home.tsx')).toContain("key: 'find-steward', label: t(\"Find my committee contact\")");
    expect(source('../lib/hatFunctions.ts')).toContain("label: functionName('rights'), href: '/feature/rights'");
    // The web English area modules that hold nav.* and today.*.
    const i18n = source('../../../../src/lib/i18n/locales/en/shell.js') + source('../../../../src/lib/i18n/locales/en/home.js');
    expect(block).not.toContain('read the guides');
    // The live My union card titled Know your rights opens Compass,
    // so the last step links straight to the /feature/rights lesson index.
    // Name the seeded lesson (20260720191847) and check the chapter
    // where each platform shows it; Account shows no chapter.
    expect(block).toContain('start with the first lesson');
    expect(block).toContain('Then check your campaign (in Settings on the web, at the top of Home in the app)');
    expect(block).not.toContain('name and campaign are right');
    expect(source('../../../../supabase/migrations/20260720191847_fresh_member_workflows.sql')).toContain("'Surprise disciplinary meeting'");
    expect(screen).toContain("index === DEFAULT_ONBOARDING_STEPS.length - 1 ? <Button label={t('Open Organizing rights')} variant=\"secondary\" onPress={() => router.push('/feature/rights')} /> : null");
    // The phone action opens the native lesson index. Web onboarding uses
    // the web guide's navigation title for its separate /m/rights link.
    const webNames: ReadonlyArray<readonly [string, string]> = [['nav.settings', 'Settings'], ['today.findSteward', 'Find my committee contact'], ['nav.knowRights', 'Organizing rights'], ['nav.home', 'Home']];
    for (const [key, name] of webNames) {
      expect(webEnglishName(i18n, key), key).toBe(name);
    }
    expect(source('../../../../src/lib/i18n/locales/es/shell.js')).toContain('"nav.knowRights": "Derechos de organización"');
  });

  // #12333 (Hardening): an alert whose scenario has no catalogue entry reads
  // the translated "Not listed", never the stored value with its underscores
  // swapped for spaces. The shared normalizer drops unknown scenarios today,
  // so this guards the screen itself.
  it('never prints a stored scenario with its underscores swapped for spaces', () => {
    for (const file of ['./MemberSupportScreen.tsx', './StewardAlertResponses.tsx']) {
      expect(source(file)).not.toMatch(/replaceAll\(\s*'_'\s*,\s*' '\s*\)/);
    }
    expect(source('./StewardAlertResponses.tsx')).toContain("scenario ? catalogLabel(scenario.label) : t('Not listed')");
    const spanish = JSON.parse(source('../lib/nativeUiSpanish.json')) as Record<string, string>;
    expect(spanish['Not listed']).toBe('Sin especificar');
  });

  // #12858 (audit ios-coordinator-101, android-coordinator-096): a member's
  // own alert note written in Spanish is shown as written, and an English
  // reader is told it is in Spanish, as in the Messages inbox.
  it('marks an alert note written in Spanish for an English reader', () => {
    expect(source('./StewardAlertResponses.tsx')).toContain('entry.notes ? <Body muted={!leads}>{contentLanguageCopy(t, language, entry.notes).prefix}{entry.notes}</Body> : null');
    // The seeded alert the audit saw (scripts/tamarack/content/support-text.mjs).
    const seeded = 'Estoy solo en el turno con seis residentes después de una ausencia.';
    expect(contentLanguageLabel('en', seeded)).toBe('Spanish');
    expect(contentLanguageLabel('es', seeded)).toBeNull();
    expect(contentLanguageLabel('en', 'Alone on shift with six residents after a call-out.')).toBeNull();
    // #13057: a Spanish reader is told an English note is in English.
    expect(contentLanguageLabel('es', 'Alone on shift with six residents after a call-out, and the charge nurse is at lunch.')).toBe('English');
    expect(contentLanguageLabel('es', seeded)).toBeNull();
  });

  it('keeps all three emergency scenarios, ordered onboarding, and staff oversight visible', () => {
    const screen = source('./MemberSupportScreen.tsx');
    expect(screen).toContain('EMERGENCY_SCENARIOS.map');
    expect(source('./StewardAlertResponses.tsx')).toContain('Alerts needing a committee member response');
    expect(screen).toContain('Complete {title}');
    expect(screen).toContain('Program and oversight');
    expect(screen).toContain('Save HR directory');
    expect(screen).toContain('Create mentorship pair');
    expect(screen).toContain('Complete pairing');
    expect(screen).toContain('Approve');
    expect(screen).toContain('function HandoffsPanel');
    expect(screen).toContain("tab === 'handoffs'");
    expect(screen).toContain("'staffOnly' in item");
    expect(screen).toContain('resolveMemberSupportHat(mode, previewHat, authorizedRoles, organizationRoles)');
    expect(screen).toContain('organizationID, organizationRoles, chapterRoles } = app');
    expect(screen).toContain('Search workers for handoff');
    expect(screen).toContain('Search receiving committee members');
    expect(screen).toContain('Acknowledge handoff');
    expect(screen).toContain('Decline handoff');
    expect(screen).toContain('Cancel handoff');
    expect(screen).toContain('Handoff history is temporarily unavailable');
    expect(screen).toContain('historyRequestRef.current !== requestId');
    expect(screen).toContain("loadError: true");
  });

  it('keeps handoff initiation and preview actions scoped to the active persona', () => {
    expect(canInitiateMemberHandoff(['steward'])).toBe(true);
    expect(canInitiateMemberHandoff(['coordinator'])).toBe(true);
    expect(canInitiateMemberHandoff(['advisor'])).toBe(false);
    expect(canInitiateMemberHandoff(['admin'])).toBe(true);
    expect(canInitiateMemberHandoff(['vp'])).toBe(true);
    expect(canInitiateMemberHandoff(['advisor', 'steward'])).toBe(true);

    const pending = [{
      id: 'handoff',
      status: 'pending',
      initiatedBy: 'initiator-persona',
      fromStewardId: 'coordinator-persona',
      toStewardId: 'steward-persona',
      canAcknowledge: true,
      canDecline: true,
      canCancel: false,
    }];
    expect(scopePreviewHandoffActions(pending, 'steward-persona', 'steward')[0]).toMatchObject({
      direction: 'incoming',
      canAcknowledge: true,
      canDecline: true,
      canCancel: false,
    });
    expect(scopePreviewHandoffActions(pending, 'advisor-persona', 'advisor')[0]).toMatchObject({
      direction: 'overseen',
      canAcknowledge: false,
      canDecline: false,
      canCancel: true,
    });
    expect(scopePreviewHandoffActions(pending, 'coordinator-persona', 'coordinator')[0]).toMatchObject({
      direction: 'outgoing',
      canAcknowledge: false,
      canDecline: false,
      canCancel: true,
    });
    expect(scopePreviewHandoffActions(pending, 'coordinator-persona', 'steward')[0]).toMatchObject({
      direction: 'outgoing',
      canCancel: false,
    });
    expect(scopePreviewHandoffActions(pending, 'initiator-persona', 'steward')[0]).toMatchObject({
      direction: 'outgoing',
      canCancel: true,
    });

    const screen = source('./MemberSupportScreen.tsx');
    expect(screen).toContain('if (!canInitiate) return;');
    expect(screen).toContain('selectedMember.userId === selectedSteward.userId');
    expect(screen).toContain('disabled={disabled || (!selectedMember || !selectedSteward || selfHandoff)}');
    expect(screen).toContain("adapter.listHandoffs(actor, { status: currentStatus })");
    expect(screen).toContain('peopleSearchRequestRef.current[kind] !== requestId');
    expect(screen).toContain('currentQuery.trim() !== query');
    expect(screen).toContain("t('Latest page · {count} pending', { count: loadedPendingCount })");
    expect(screen.match(/maxLength=\{100\}/g)).toHaveLength(2);
  });

  it('shares preview handoff changes across hats and limits receivers to committee member grants', () => {
    const directory = [
      { userId: 'sam', label: 'Sam Okafor', chapterId: 'wor', roles: ['steward'], switchablePreviewHat: true },
      { userId: 'maya', label: 'Maya Chen', chapterId: 'wor', roles: [] },
      { userId: 'jordan', label: 'Jordan Lee', chapterId: 'wor', roles: ['steward'] },
    ];
    expect(searchPreviewHandoffPeople('member', 'maya', directory)).toEqual([
      { userId: 'maya', displayName: 'Maya Chen' },
    ]);
    expect(searchPreviewHandoffPeople('steward', 'maya', directory)).toEqual([]);
    expect(searchPreviewHandoffPeople('steward', 'sam', directory)).toEqual([
      { userId: 'sam', displayName: 'Sam Okafor' },
    ]);
    expect(searchPreviewHandoffPeople('steward', 'jordan', directory)).toEqual([]);

    const seed: MemberHandoff[] = [{
      id: 'handoff',
      memberId: 'member',
      memberName: 'Worker',
      initiatedBy: 'coordinator',
      fromStewardId: 'coordinator',
      fromStewardName: 'Campaign lead',
      toStewardId: 'sam',
      toStewardName: 'Sam Okafor',
      direction: 'outgoing',
      status: 'pending',
      note: '',
      canAcknowledge: false,
      canDecline: false,
      canCancel: true,
      createdAt: '2026-08-31T00:00:00.000Z',
    }];
    expect(scopePreviewHandoffActions(readPreviewHandoffs(seed), 'sam', 'steward')[0]).toMatchObject({
      direction: 'incoming',
      canAcknowledge: true,
      canDecline: true,
      canCancel: false,
    });
    const unrelated = [{
      ...seed[0]!,
      id: 'unrelated-handoff',
      initiatedBy: 'coordinator',
      fromStewardId: 'coordinator',
      toStewardId: 'jordan',
    }];
    expect(scopePreviewHandoffActions(unrelated, 'sam', 'steward')).toEqual([]);
    expect(scopePreviewHandoffActions(unrelated, 'advisor', 'advisor')[0]).toMatchObject({
      direction: 'overseen',
    });
    updatePreviewHandoffs(seed, (current) => current.map((item) => ({
      ...item,
      status: 'acknowledged',
    })));
    expect(readPreviewHandoffs(seed)[0]?.status).toBe('acknowledged');

    resetPreviewHandoffs();
    expect(readPreviewHandoffs(seed)[0]?.status).toBe('pending');
    expect(source('../state/AppProvider.tsx')).toContain('resetPreviewHandoffs();');
    // The merged Worker support screen keeps the demo read-only ("Preview
    // changes are not saved."), so its pending count reads the loaded list.
    expect(source('./MemberSupportScreen.tsx')).toContain(
      "model.handoffs.items.filter((item) => item.status === 'pending').length",
    );
  });

  // BUG-UG-NATIVE-HR-CONTACT-RECORDER-DEFAULTS-MEMBER-SELECTOR-STAFF-MEMBER-S-20260921
  it('opens the staff HR contact recorder with no worker preselected', () => {
    const screen = source('./MemberSupportScreen.tsx');
    expect(screen).toContain("contactDraft.value.memberUserId || (model.staff ? '' : model.viewerUserId ?? '')");
    expect(screen).not.toContain("const [memberUserId, setMemberUserId] = useBusinessDraftState(model.viewerUserId ?? '');");
    expect(screen).toContain('(model.staff && !memberUserId)');
    expect(screen).toContain('memberUserId: model.staff ? memberUserId : null');
  });

  it('separates failed Worker Support outcomes from successful ones', async () => {
    // A settled write keeps the success tone; a rejected one carries the error
    // tone, which is the branch that renders the shared destructive Notice.
    await expect(settleMemberSupportCommit(async () => 'written', 'Accommodation request sent.'))
      .resolves.toEqual({ ok: true, notice: { message: 'Accommodation request sent.', tone: 'success' } });
    await expect(settleMemberSupportCommit(async () => { throw new Error('refused'); }, 'Accommodation request sent.'))
      .resolves.toEqual({ ok: false, notice: { message: MEMBER_SUPPORT_COMMIT_FAILURE, tone: 'error' } });
    // The answer of the write decides. A page that cannot be read after it takes
    // nothing back (#16739); the screen says beside it that the page may be old.
    // A resolved alert keeps its own way of saying so.
    const unread = async () => { throw { code: '42501', message: 'authentication required' }; };
    await expect(settleMemberSupportCommit(async () => undefined, 'HR contact recorded.', unread))
      .resolves.toEqual({ ok: true, notice: { message: 'HR contact recorded.', tone: 'success' } });
    await expect(settleMemberSupportCommit(async () => undefined, 'Emergency alert resolved.', unread, false, true))
      .resolves.toEqual({ ok: false, notice: { message: MEMBER_SUPPORT_COMMIT_FAILURE, tone: 'error' } });
    for (const refusal of [
      { status: 403, code: 'SENSITIVE_DATA_UNAVAILABLE', message: 'sensitive-data-write-refused' },
      { code: '22023', message: 'idempotency key belongs to another contact' },
    ]) {
      await expect(settleMemberSupportCommit(async () => { throw refusal; }, 'HR contact recorded.'))
        .resolves.toEqual({ ok: false, notice: { message: MEMBER_SUPPORT_COMMIT_FAILURE, tone: 'error' } });
    }
    // Record 16179: a failed alert to a Steward says what became of the alert.
    const alertWords = async (refusal: unknown) =>
      (await settleMemberSupportCommit(async () => { throw refusal; }, 'Urgent committee member alert sent.', undefined, true)).notice?.message;
    for (const lost of [{ code: '', message: 'TypeError: Network request failed' }, new Error('fetch failed: The request timed out.'),
      { code: '', message: '<html>502 Bad Gateway</html>' }, { code: '08006', message: 'connection failure' }, { code: '57P01', message: 'terminating connection due to administrator command' }, { code: 'PGRST001', message: 'Database client error' }]) {
      await expect(alertWords(lost)).resolves.toBe(ALERT_NOT_CONFIRMED);
    }
    const refusals: [unknown, string][] = [
      [{ code: 'PGRST301', message: 'JWT expired' }, 'Sign in again, then send it.'],
      [{ code: '42501', message: 'mfa required' }, 'This account needs two-step verification first.'],
      [{ code: '42501', message: 'permission denied' }, 'You don’t have access to send it here.'],
      [{ code: '22023', message: 'invalid emergency alert' }, 'Check what you entered, then send it again.'],
      [{ code: '57014', message: 'canceling statement due to statement timeout' }, 'Send it again.'],
      [Object.assign(new Error('The account changed before this was sent.'), { name: 'WriterSessionChanged' }), 'Send it again.'],
    ];
    for (const [refusal, reason] of refusals) {
      const words = `Your alert was not sent. No committee member has been told. ${reason}`;
      await expect(alertWords(refusal)).resolves.toBe(words);
      expect(Object.hasOwn(nativeUiSpanish, words), words).toBe(true);
    }
    expect(source('../../../../src/lib/sessionBoundWriter.js')).toContain('this.name = "WriterSessionChanged"');
    // The server took the alert; only the page's own reading failed.
    await expect(settleMemberSupportCommit(async () => 'sent', 'Urgent committee member alert sent.', async () => { throw new Error('offline'); }, true))
      .resolves.toEqual({ ok: false, notice: { message: ALERT_SENT_UNSHOWN, tone: 'error' } });
    expect(isFailureNotice(successNotice('Emergency alert resolved.'))).toBe(false);
    // #16029: specific emergency-resolve refusal tokens surface exact reasons on native.
    const resolveRefusals: [unknown, string][] = [
      [{ code: '22023', details: 'emergency_alert_already_resolved', message: 'emergency alert is already resolved' }, 'This emergency alert has already been resolved.'],
      [{ code: '42501', details: 'emergency_alert_mfa_required', message: 'mfa required' }, 'Two-step verification is required on this session to resolve an emergency alert.'],
      [{ code: '22023', details: 'emergency_alert_steward_required', message: 'only a covering committee member' }, 'Only an active committee member covering this worker in this campaign can resolve this emergency alert.'],
      [{ code: '22023', details: 'emergency_alert_not_in_coverage', message: 'open emergency alert not found in your steward coverage for this union' }, 'This open alert is no longer in the committee coverage for this campaign, or it was already closed.'],
      [{ code: '22023', details: 'emergency_alert_not_open', message: 'emergency alert is not open' }, 'This checklist does not have an open emergency alert.'],
    ];
    for (const [error, expected] of resolveRefusals) {
      await expect(settleMemberSupportCommit(async () => { throw error; }, 'Emergency alert resolved.', undefined, false, true))
        .resolves.toMatchObject({ ok: false, notice: { message: expected, tone: 'error' } });
    }
    // Resolve action maps plain 42501 mfa required (enrolled TOTP on aal1 session) to the two-step alert sentence,
    // while generic 42501 mfa required on non-resolve writes keeps its existing copy.
    await expect(settleMemberSupportCommit(async () => { throw { code: '42501', message: 'mfa required' }; }, 'Emergency alert resolved.', undefined, false, true))
      .resolves.toEqual({ ok: false, notice: { message: 'Two-step verification is required on this session to resolve an emergency alert.', tone: 'error' } });
    await expect(settleMemberSupportCommit(async () => { throw { code: '22023', details: 'emergency_alert_already_resolved', message: 'already resolved' }; }, 'Emergency alert resolved.', undefined, false, true))
      .resolves.toEqual({ ok: false, notice: { message: 'This emergency alert has already been resolved.', tone: 'error' }, staleResolve: true, alertClosed: true });
    // Generic 42501 MFA refusal without the emergency detail token keeps its existing copy.
    await expect(settleMemberSupportCommit(async () => { throw { code: '42501', message: 'mfa required' }; }, 'Saved.'))
      .resolves.toEqual({ ok: false, notice: { message: 'This change needs two-step verification on this account, so nothing was saved.', tone: 'error' } });
    expect(failureNotice('Handoff history could not be refreshed.')).toEqual({
      message: 'Handoff history could not be refreshed.',
      tone: 'error',
    });
    expect(successNotice('')).toBeNull();
    expect(failureNotice('')).toBeNull();

    const screen = source('./MemberSupportScreen.tsx');
    // Every handoff notice the panel raises is either a clear or an error tone;
    // none may reach the success-styled setter as a bare string again.
    const handoffNotices = [...screen.matchAll(/onNotice\((.{0,14})/g)].map((match) => match[1] ?? '');
    expect(handoffNotices.length).toBeGreaterThanOrEqual(7);
    for (const call of handoffNotices) {
      expect(call.startsWith('null)') || call.startsWith('failureNotice(')).toBe(true);
    }
    for (const message of [
      "failureNotice('Handoff history could not be refreshed.')",
      "failureNotice('Handoff history could not be filtered.')",
      "failureNotice('Older handoffs could not be loaded.')",
      'search could not be completed.`)',
    ]) expect(screen).toContain(message);

    // The two tones render differently: destructive Notice for errors, the
    // primary-colored live line for confirmations.
    expect(screen).toContain("notice.tone === 'error'");
    expect(screen).toContain("<Notice key={notice.attempt} announce={!announcedOnce} tone={notice.message === ALERT_SENT_UNSHOWN ? 'good' : 'bad'}>{noticeMessage}</Notice>");
    // The screen owns the announcements of accommodation and alert failures across dock moves.
    // Other errors still announce through Notice, and successes on iOS here.
    expect(screen).toContain("announcedOnce || (notice.tone !== 'error' && Platform.OS === 'ios')");
    expect(screen).toContain('<Body style={{ color: theme.primary }}><Text accessibilityLiveRegion="polite">{noticeMessage}</Text></Body>');
    expect(screen).toContain("useBusinessDraftState<{ message: string; tone: MemberSupportNoticeTone; alertBy?: string; attempt: number; placement: SavePlacement | null; unread?: boolean }>({ message: '', tone: 'success', attempt: 0, placement: null })");
    expect(screen).not.toContain("setNotice('That change was not confirmed. Try again.')");
    expect(screen).not.toMatch(/\{notice\.message \? </);

    // The destructive cue and its single announcement live in the shared
    // component, so pin them here too.
    const ui = source('../components/ui.tsx');
    expect(ui).toMatch(/export function Notice\(\{ children\b/);
    expect(ui).toContain('borderColor: theme.destructive');
    expect(ui).toContain("name={tone === 'good' ? 'checkmark-circle' : 'alert-circle'}");
    // Its single announcement is the shared queue, on iOS and Android (#10918).
    expect(ui).toMatch(/export function Notice[\s\S]*?useOutcomeAnnouncement\(announce \? spoken \?\? children : null,/);
    expect(source('../lib/outcomeAnnouncement.ts')).toMatch(/export function useOutcomeAnnouncement[\s\S]*?queueAccessibilityAnnouncement\(\s*words,[\s\S]*?useSaidInFront\(enqueue, message,/);
  });

  it('uses semantic theme tokens and 48-point controls', () => {
    const screen = source('./MemberSupportScreen.tsx');
    expect(screen).toContain('minimumTouchTarget');
    expect(screen).toContain('theme.quietForeground');
    expect(screen).toContain('accessibilityRole="button"');
    expect(screen).toContain('accessibilityState={{ selected: tab === item.id }}');
    expect(screen).not.toContain('accessibilityRole="tab"');
    expect(screen).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(source('./StewardAlertResponses.tsx').replace(/^.*#15838.*$/gmu, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it('uses semantic theme tokens, 48-point controls, and a coherent rolling preview history', () => {
    const screen = source('./MemberSupportScreen.tsx');
    expect(screen).toContain('minimumTouchTarget');
    expect(screen).toContain('theme.quietForeground');
    expect(screen).toContain('accessibilityRole="button"');
    expect(screen).toContain('accessibilityState={{ selected: tab === item.id }}');
    expect(screen).not.toContain('accessibilityRole="tab"');
    expect(screen).toContain("'2024-11-07T15:30:00.000Z'");
    expect(screen).toContain("'2025-03-18T14:00:00.000Z'");
    expect(screen).toContain("'2025-10-09T16:00:00.000Z'");
    expect(screen).toContain("'2026-08-12T17:00:00.000Z'");
    expect(screen).toContain("'2026-08-19T14:30:00.000Z'");
    expect(screen).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(source('./StewardAlertResponses.tsx').replace(/^.*#15838.*$/gmu, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  // Tooling ledger 945 (b): a success receipt is shown and spoken through
  // catalogLabel, so every one the screen can commit needs a Spanish entry.
  // The screens are read for the literal each commit() or change() call passes
  // as its success text, through a const the call names when it names one.
  it('has a Spanish catalogue entry for every success receipt the screens commit', () => {
    const receipts: string[] = [];
    const unresolved: string[] = [];
    const calls: ReadonlyArray<[string, string, number]> = [['./MemberSupportScreen.tsx', 'commit', 1], ['./NativeOnboardingOversight.tsx', 'change', 3]];
    for (const [path, callee, index] of calls) {
      const file = ts.createSourceFile(path, source(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const collect = (node: ts.Expression | undefined, scope: ts.Node): void => {
        if (!node) return;
        if (ts.isStringLiteralLike(node)) receipts.push(node.text);
        else if (ts.isParenthesizedExpression(node)) collect(node.expression, scope);
        // The alert's receipt depends on its answer (record 16060).
        else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) collect(node.body, scope);
        else if (ts.isConditionalExpression(node)) { collect(node.whenTrue, scope); collect(node.whenFalse, scope); }
        else if (ts.isIdentifier(node)) {
          // The nearest enclosing function that declares the name.
          const find = (child: ts.Node): ts.VariableDeclaration | undefined =>
            ts.isVariableDeclaration(child) && ts.isIdentifier(child.name) && child.name.text === node.text ? child : ts.forEachChild(child, find);
          let found: ts.VariableDeclaration | undefined;
          for (let outer: ts.Node | undefined = scope; outer && !found; outer = outer.parent) if (ts.isFunctionLike(outer) || ts.isSourceFile(outer)) found = find(outer);
          if (found?.initializer) collect(found.initializer, scope); else unresolved.push(`${path}: ${node.text}`);
        } else unresolved.push(`${path}: ${node.getText(file)}`);
      };
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === callee) {
          let scope: ts.Node = node;
          while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent;
          collect(node.arguments[index], scope);
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    expect(unresolved).toEqual([]);
    expect(receipts.length).toBeGreaterThanOrEqual(20);
    expect(receipts).toContain('HR contact recorded.');
    expect(receipts).toContain('Handoff declined.');
    expect(receipts).toContain('Onboarding progress reset.');
    const spanish: Readonly<Record<string, string>> = nativeUiSpanish;
    expect(receipts.filter((receipt) => !spanish[receipt] || spanish[receipt] === receipt)).toEqual([]);
  });
});

function localRetainedDraft<T>({ empty }: { empty: T }) {
  const [value, setValue] = useState<T>(empty);
  return {
    shown: true,
    value,
    set(patch: Partial<T> | ((previous: T) => T)) {
      setValue((previous) => (typeof patch === 'function' ? patch(previous) : { ...previous, ...patch }));
    },
    discard() { setValue(empty); },
  };
}

// Ledger 694 (record #9254): while an earlier write is unconfirmed the
// mentorship card's write controls are withdrawn, and a draft is cleared only
// after commit says the write was sent. The card is the real
// MentorshipPairCard from the screen, drawn on the shared stand-in.
function mentorshipPairCard() {
  const path = './MemberSupportScreen.tsx';
  const file = ts.createSourceFile(path, source(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'MentorshipPairCard');
  if (!declaration) throw new Error('Missing MentorshipPairCard');
  const js = ts.transpile(`(${declaration.getText(file)})`, {
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h', jsxFragmentFactory: 'Fragment',
  });
  return runInNewContext(js, {
    h, Fragment, useRef, useEffect, useApp: () => ({}), useRetainedDraft: localRetainedDraft,
    useRetainedDraftKey: () => null, readRetainedDraft: () => null, settleRetainedDraft: () => false,
    needsStepUp: () => false, provesNothingSaved: () => false,
    KeptWordsLine: () => null, keptWordsHint: (_t: unknown, _kept: unknown, hint?: string) => hint, wordsAreWaiting: () => false,
    mentorshipGoalSurface: {}, mentorshipNoteSurface: {}, mentorshipOutcomeSurface: {}, EMPTY_SUPPORT_TEXT: { text: '' },
    useTheme: () => ({}), useBusinessDraftState: useState, useStepUpText: () => (_sent: unknown, work: () => Promise<unknown>) => work(), styles: {}, BUSINESS_SAVED_STALE,
    useNativeUi: () => ({ language: 'en', t: nativeUiText('en') }), deviceCalendarDay, localeFor,
    useKeyboardRevealBlocks: () => () => ({ docked: false }),
    ActionsWithDock: ({ children }: { children?: React.ReactNode }) => children,
    StepMark: () => null,
    Card: ui.Card, Body: ui.Body, Heading: ui.Heading, Button: ui.Button,
    ReasonedPressable: native.Pressable, Text: native.Text, TextInput: native.TextInput, View: native.View,
  }) as (props: Record<string, unknown>) => ReturnType<typeof h>;
}

describe('mentorship card writes (ledger 694)', () => {
  const pair = {
    id: 'pair-a', status: 'active', startedOn: '2026-11-01', outcome: null, mentorLabel: 'Mentor A', menteeLabel: 'Mentee B',
    goals: [{ id: 'goal-a', title: 'Learn the contract', completed: false }], notes: [],
  };
  const adapter = { saveMentorshipGoal: vi.fn(), addMentorshipNote: vi.fn(), transitionMentorshipPair: vi.fn() };
  const platforms: ('ios' | 'android')[] = ['ios', 'android'];
  let view: native.Rendered | null = null;
  afterEach(async () => { await view?.unmount(); view = null; native.setPlatform('ios'); });

  async function card(platform: 'ios' | 'android', disabled: boolean, commit: (operation: () => Promise<unknown>, success: string) => Promise<boolean>) {
    native.setPlatform(platform);
    view = await native.render(h(mentorshipPairCard(), { pair, staff: true, actor: {}, adapter, busy: false, disabled, commit }));
    const field = (name: string) => native.getExposed(view!.container, name) as HTMLInputElement;
    await native.type(field('New goal for Mentee B'), 'Bring the issue file');
    await native.type(field('New note for Mentee B'), 'Met after the shift');
    return { container: view.container, field };
  }

  it.each(platforms)('withdraws every write control while an earlier write is unconfirmed on %s, and keeps both drafts', async (platform) => {
    const commit = vi.fn(async () => false);
    const { container, field } = await card(platform, true, commit);
    for (const name of ['Add goal', 'Add note', 'Complete pairing', 'Cancel pairing', /Learn the contract/u]) {
      const control = native.getExposed(container, name);
      expect(control.getAttribute('aria-disabled'), String(name)).toBe('true');
      await native.press(control);
    }
    expect(commit).not.toHaveBeenCalled();
    expect(field('New goal for Mentee B').value).toBe('Bring the issue file');
    expect(field('New note for Mentee B').value).toBe('Met after the shift');
  });

  it.each(platforms)('keeps the typed goal and note when commit refuses on %s', async (platform) => {
    const commit = vi.fn(async () => false);
    const { container, field } = await card(platform, false, commit);
    await native.press(native.getExposed(container, 'Add goal'));
    await native.press(native.getExposed(container, 'Add note'));
    expect(commit).toHaveBeenCalledTimes(2);
    expect(field('New goal for Mentee B').value).toBe('Bring the issue file');
    expect(field('New note for Mentee B').value).toBe('Met after the shift');
  });

  it.each(platforms)('clears the goal and note only once commit sends them on %s', async (platform) => {
    const commit = vi.fn<(operation: () => Promise<unknown>, success: string) => Promise<boolean>>(async () => true);
    const { container, field } = await card(platform, false, commit);
    await native.press(native.getExposed(container, 'Add goal'));
    await native.press(native.getExposed(container, 'Add note'));
    expect(commit.mock.calls.map(([, success]) => success)).toEqual(['Mentorship goal saved.', 'Mentorship note saved.']);
    expect(field('New goal for Mentee B').value).toBe('');
    expect(field('New note for Mentee B').value).toBe('');
  });

  it.each(platforms)('keeps text typed while the write is pending when commit sends the earlier draft on %s', async (platform) => {
    const sent: Array<(saved: boolean) => void> = [];
    const commit = vi.fn<(operation: () => Promise<unknown>, success: string) => Promise<boolean>>(
      () => new Promise<boolean>((resolve) => { sent.push(resolve); }),
    );
    const { container, field } = await card(platform, false, commit);
    await native.press(native.getExposed(container, 'Add goal'));
    await native.press(native.getExposed(container, 'Add note'));
    await native.type(field('New goal for Mentee B'), 'Ask about overtime');
    await native.type(field('New note for Mentee B'), 'Follow up on Friday');
    await act(async () => { for (const resolve of sent) resolve(true); });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(field('New goal for Mentee B').value).toBe('Ask about overtime');
    expect(field('New note for Mentee B').value).toBe('Follow up on Friday');
  });
});

//  (M2-7): a request that is not sent stays in the box, as the
// mentorship goal and note do. The panel is the real AccommodationPanel.
describe('accommodation request draft (record #9469)', () => {
  const path = './MemberSupportScreen.tsx';
  const file = ts.createSourceFile(path, source(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'AccommodationPanel');
  if (!declaration) throw new Error('Missing AccommodationPanel');
  const js = ts.transpile(`(${declaration.getText(file)})`, { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h', jsxFragmentFactory: 'Fragment' });
  const AccommodationPanel = runInNewContext(js, {
    h, Fragment, useRef, useEffect, useApp: () => ({}), useRetainedDraft: localRetainedDraft,
    useRetainedDraftKey: () => null, readRetainedDraft: () => null, settleRetainedDraft: () => false,
    needsStepUp: () => false, provesNothingSaved: () => false,
    KeptWordsLine: () => null, keptWordsHint: (_t: unknown, _kept: unknown, hint?: string) => hint, wordsAreWaiting: () => false,
    accommodationRequestSurface: {}, EMPTY_ACCOMMODATION_REQUEST: { requestType: 'schedule', description: '' },
    useTheme: () => ({}), useBusinessDraftState: useState, useStepUpText: () => (_sent: unknown, work: () => Promise<unknown>) => work(), styles: {}, ACCOMMODATION_TYPES: ['schedule'],
    useNativeUi: () => ({ language: 'en', t: nativeUiText('en') }), accommodationTypes: { schedule: 'Schedule' },
    choiceLabel: (labels: Record<string, string>, value: string) => labels[value] ?? value,
    radioChoiceLabel: () => undefined, label: (value: string) => value, StateMessage: () => null,
    accommodationStatusLabel: (status: string) => `Request ${status}`,
    // #14110: the mounted suite (memberSupportAccommodationDecision) runs the
    // real History fold and staff decision.
    AccommodationHistory: () => null, AccommodationStaffDecision: () => null,
    // The mounted Member support suite runs the real counter.
    LengthCounter: () => null,
    // Outside a Screen the keyboard reveal gives inert block and field props.
    useKeyboardRevealBlocks: () => () => ({ block: {}, field: {}, docked: false, hiddenWhileDocked: {} }),
    DockedActions: () => null,
    StepMark: () => null,
    Card: ui.Card, Body: ui.Body, Heading: ui.Heading, Button: ui.Button,
    Pressable: native.Pressable, Text: native.Text, TextInput: native.TextInput, View: native.View,
  }) as (props: Record<string, unknown>) => ReturnType<typeof h>;
  let view: native.Rendered | null = null;
  afterEach(async () => { await view?.unmount(); view = null; native.setPlatform('ios'); });

  it.each<'ios' | 'android'>(['ios', 'android'])('keeps the typed request when it is not sent, and clears it once sent, on %s', async (platform) => {
    native.setPlatform(platform);
    const commit = vi.fn<(operation: () => Promise<unknown>, success: string) => Promise<boolean>>(async () => false);
    const model = { accommodations: [], staff: false, viewerUserId: 'member-a' };
    view = await native.render(h(AccommodationPanel, { model, actor: {}, adapter: { createAccommodation: vi.fn() }, busy: false, disabled: false, commit }));
    const box = () => native.getExposed(view!.container, 'Requested accommodation') as HTMLInputElement;
    await native.type(box(), 'Move my shift start to 9 AM');
    await native.press(native.getExposed(view.container, 'Submit request'));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(box().value).toBe('Move my shift start to 9 AM');
    commit.mockResolvedValueOnce(true);
    await native.press(native.getExposed(view.container, 'Submit request'));
    expect(box().value).toBe('');
  });

  // The function-test bot reads a request's status
  // only inside that request's own named container.
  it('names each request and its own status, inside that request only', async () => {
    const request = (id: string, description: string, status: string) => ({ id, memberUserId: 'member-a', memberLabel: 'Avery Lake', requestType: 'schedule', description, status, staffNote: '', submittedAt: '2026-11-20T15:00:00Z' });
    const model = { accommodations: [request('a', 'Mat (ref one)', 'withdrawn'), request('b', 'Chair (ref two)', 'submitted')], staff: false, viewerUserId: 'member-a' };
    view = await native.render(h(AccommodationPanel, { model, actor: {}, adapter: {}, busy: false, disabled: false, commit: vi.fn(async () => true) }));
    const rows = [...view.container.querySelectorAll('[data-testid="accommodation-request"]')];
    // Each card carries exactly one of the two references, each reference is on
    // one card only, and a card with neither fails.
    expect(rows.map((row) => ['(ref one)', '(ref two)'].filter((ref) => row.textContent?.includes(ref)))).toEqual([['(ref one)'], ['(ref two)']]);
    expect(rows.map((row) => [...row.querySelectorAll('[data-testid="accommodation-request-status"]')].map((node) => node.textContent))).toEqual([['Request withdrawn'], ['Request submitted']]);
  });
});
