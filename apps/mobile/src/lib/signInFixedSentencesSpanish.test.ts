// #15510: the phone's two-step screen showed three recovery answers in English
// to a Spanish reader. A sentence written inside t('...') is checked by its
// type; one that arrives through a constant, a function or an error message is
// a plain string, and nativeCatalogLabel shows it in English when the Spanish
// catalogue has no entry. These cases send every such sentence of the sign-in
// screens through the same lookup.
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

// offlineSignOutCleanup is read for its sentence only; its device storage is not.
vi.mock('./deviceStoreSpace', () => ({ inStoreDemoSpace: () => false }));
vi.mock('../services/optionalFileSystem', () => ({ loadFileSystem: () => null }));
vi.mock('../services/offlineAvailability', () => ({ purgeOfflineAvailability: async () => true, suspendOfflineAvailability: () => undefined }));
vi.mock('../services/publicLearningDownloads', () => ({ purgePublicLearningForSignOut: async () => true }));
vi.mock('./config', () => ({ mobileConfig: { backendConfigured: false, supabaseUrl: null, portalBaseUrl: 'https://app.unionground.example' } }));

import { ACCOUNT_CLEANUP_MESSAGE } from '../services/accountLocalTeardown';
import { MFA_SERVICE_UNAVAILABLE } from '../services/authFetch';
import { OFFLINE_CLEANUP_MESSAGE } from '../services/offlineSignOutCleanup';
import { PASSWORD_SIGN_IN_RATE_LIMITED, PASSWORD_SIGN_IN_UNREACHABLE } from '../services/passwordSignIn';
import {
  GLOBAL_SIGN_OUT_INCOMPLETE_MESSAGE, globalSignOutIncompleteSignedOutMessage, localizeSignOutMessage, signOutFailureMessage,
} from '../services/signOutFailure';
import { AUTHENTICATOR_CODE_BLOCKED } from './authenticatorCode';
import { MFA_RECOVERY_CODE_BLOCKED, MFA_RECOVERY_CODE_HINT, mfaRecoveryMessage, type MfaRecoveryOutcome } from './mfaRecovery';
import { createNativeAuthGate } from './nativeAuthGate';
import { nativeCatalogLabel } from './nativeUiCopy';
import { SESSION_UNAVAILABLE_ERROR, sessionUnavailableCopy } from './sessionUnavailableCopy';
import { staffTwoStepSettings } from './staffTwoStepNotice';

const spanish = (text: string) => nativeCatalogLabel('es', text);
/** The sentences a Spanish reader would see in English. */
const english = (sentences: readonly string[], translate = spanish) => sentences.filter((text) => translate(text) === text);

function parse(path: string): ts.SourceFile {
  const url = new URL(path, import.meta.url);
  return ts.createSourceFile(url.pathname, readFileSync(url, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
/** The first argument of every call to one of `names`. */
function firstArguments(source: ts.SourceFile, names: readonly string[]): ts.Expression[] {
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.includes(node.expression.text) && node.arguments[0]) found.push(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

// A Record, so an outcome added to the type fails here until it is listed.
const OUTCOMES: Record<MfaRecoveryOutcome, true> = { recovered: true, rejected: true, unavailable: true, 'cleanup-required': true };
const recoveryMessages = (Object.keys(OUTCOMES) as MfaRecoveryOutcome[]).map(mfaRecoveryMessage);

describe('fixed sentences on the two-step screen in Spanish', () => {
  it('translates every recovery outcome', () => {
    expect(new Set(recoveryMessages).size).toBe(4);
    expect(english(recoveryMessages)).toEqual([]);
  });

  // What each expression the screen hands to report() can hold. A new one
  // fails below until its sentences are listed here.
  const REPORTED: Record<string, readonly string[]> = {
    message: [PASSWORD_SIGN_IN_UNREACHABLE, PASSWORD_SIGN_IN_RATE_LIMITED, MFA_SERVICE_UNAVAILABLE],
    recoveryCodeBlockedReason: [MFA_RECOVERY_CODE_BLOCKED],
    "mfaRecoveryMessage('unavailable')": recoveryMessages,
    'mfaRecoveryMessage(outcome)': recoveryMessages,
    'twoStep.openFailed': [staffTwoStepSettings().openFailed],
  };
  it('translates every sentence passed to report()', () => {
    const reported = firstArguments(parse('../../app/mfa-challenge.tsx'), ['report']);
    const expressions = reported.filter((node) => !ts.isStringLiteralLike(node)).map((node) => node.getText());
    expect([...new Set(expressions)].sort()).toEqual(Object.keys(REPORTED).sort());
    const sentences = [...reported.filter(ts.isStringLiteralLike).map((node) => node.text), ...Object.values(REPORTED).flat()];
    expect(sentences.length).toBeGreaterThan(expressions.length);
    expect(english(sentences)).toEqual([]);
  });

  it('translates the code rules and the account-check notices', () => {
    const notices = [sessionUnavailableCopy('offline'), sessionUnavailableCopy('assurance')].flatMap(({ title, body }) => [title, body]);
    expect(english([AUTHENTICATOR_CODE_BLOCKED, MFA_RECOVERY_CODE_HINT, ...notices])).toEqual([]);
  });
});

describe('fixed sentences the app hands to the sign-in screens in Spanish', () => {
  const signOutFailures = (['transport', 'service', 'local'] as const).flatMap((kind) => [true, false].flatMap((serverSignOutPrepared) =>
    (['local', 'global'] as const).map((scope) => signOutFailureMessage(kind, { serverSignOutPrepared, scope }))));

  it('translates every account error, sign-out error and sign-in notice written in AppProvider', () => {
    const literals = firstArguments(parse('../state/AppProvider.tsx'), ['setError', 'setSignOutError', 'setSignInNotice'])
      .filter(ts.isStringLiteralLike).map((node) => node.text);
    expect(literals.length).toBeGreaterThan(10);
    expect(english([...literals, ...Object.values(SESSION_UNAVAILABLE_ERROR), ...signOutFailures,
      ACCOUNT_CLEANUP_MESSAGE, OFFLINE_CLEANUP_MESSAGE, GLOBAL_SIGN_OUT_INCOMPLETE_MESSAGE])).toEqual([]);
  });

  // An unrecovered upload after an incomplete Sign out everywhere opens the
  // two-step screen with both sentences in one message.
  it('translates both halves of a joined sign-out warning', () => {
    const upload = 'An interrupted attachment upload could not be recovered securely. Keep protected data locked and try again.';
    const shown = localizeSignOutMessage(globalSignOutIncompleteSignedOutMessage(upload), spanish);
    expect(shown).toBe(globalSignOutIncompleteSignedOutMessage(upload, spanish));
    expect(shown).not.toContain('interrupted attachment');
    expect(shown).not.toContain('Sign out everywhere did not finish');
  });

  it('translates the refusal of a second sign-in request', () => {
    const gate = createNativeAuthGate();
    gate.begin(null);
    let refusal = '';
    try { gate.begin(null); } catch (error) { refusal = error instanceof Error ? error.message : ''; }
    expect(refusal).not.toBe('');
    expect(english([refusal])).toEqual([]);
  });
});
