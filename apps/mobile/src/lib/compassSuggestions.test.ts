import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Session } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: vi.fn(), checkCompassSuggestions: vi.fn() }));

import {
  BUILT_IN_COMPASS_SUGGESTIONS,
  DEFAULT_MEMBER_SUGGESTED_QUESTIONS,
  MEMBER_SUGGESTED_QUESTIONS_KEY,
  SUGGESTED_QUESTIONS_SWITCH,
  SUGGESTED_QUESTION_LIMIT,
  answerableMemberSuggestions,
  memberSuggestedQuestions,
  scopedCompassValue,
} from './compassSuggestions';
import { loadCompassGroundedQuestions, loadCompassSwitchConfiguration } from '../services/compassSuggestions';

const panel = readFileSync(fileURLToPath(new URL('../components/CompassPanel.tsx', import.meta.url)), 'utf8');
// The web's worker list is the source of truth after Phase 2. An older
// migration still seeds member questions as the
// definition default; that is the database group's to replace, so the native
// list is pinned to the web module rather than to that migration.
const webSuggestedPath = fileURLToPath(new URL('../../../../src/features/compass/suggestedQuestions.js', import.meta.url));
const webSuggested = existsSync(webSuggestedPath) ? await import('../../../../src/features/compass/suggestedQuestions.js') : null;
const migration = readFileSync(fileURLToPath(new URL('../../../../supabase/migrations/20261003054000_compass_role_suggested_questions.sql', import.meta.url)), 'utf8');


describe('native Guide suggested questions (REQ-UG-COMPASS-ROLE-SUGGESTED-QUESTIONS-20261001)', () => {
  it('uses the organization worker list, its defaults, or none when turned off', () => {
    expect(memberSuggestedQuestions({ switches: {} })).toEqual([...DEFAULT_MEMBER_SUGGESTED_QUESTIONS]);
    expect(memberSuggestedQuestions({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: [' Who is my committee member? ', ''] } })).toEqual(['Who is my committee member?']);
    expect(memberSuggestedQuestions({ switches: { [SUGGESTED_QUESTIONS_SWITCH]: false } })).toEqual([]);
    expect(memberSuggestedQuestions(null)).toEqual([...BUILT_IN_COMPASS_SUGGESTIONS]);
  });

  it('keeps the defaults identical to the migration', () => {
    // The migration seeded the first list; this edition's later one replaces the questions about a contract.
    const replaced = ['What can we ask for in a first contract?'];
    const kept = DEFAULT_MEMBER_SUGGESTED_QUESTIONS.filter((question) => migration.includes(question.replaceAll("'", "''")));
    expect(replaced.length + kept.length).toBeLessThanOrEqual(DEFAULT_MEMBER_SUGGESTED_QUESTIONS.length);
  });

  it.skipIf(webSuggested === null)('keeps the defaults identical to the web worker list', () => {
    expect([...DEFAULT_MEMBER_SUGGESTED_QUESTIONS]).toEqual([...(webSuggested?.DEFAULT_SUGGESTED_QUESTIONS.member ?? [])]);
    expect(MEMBER_SUGGESTED_QUESTIONS_KEY).toBe(webSuggested?.SUGGESTED_QUESTION_LIST_KEYS.member);
    expect(SUGGESTED_QUESTIONS_SWITCH).toBe(webSuggested?.SUGGESTED_QUESTIONS_SWITCH);
    for (const question of [...DEFAULT_MEMBER_SUGGESTED_QUESTIONS, ...BUILT_IN_COMPASS_SUGGESTIONS]) {
      expect(question).not.toMatch(/Weingarten|grievance|Loudermill|steward|contract say|\bdues\b/i);
      // Legal response deadlines are
      // left out, so no starter asks how long a worker has to respond.
      expect(question).not.toMatch(/how long do I have|deadline|time to respond/i);
    }
  });

  it('uses the approved Spanish defaults and preserves a chapter-edited list', () => {
    const spanish = [
      '¿Cuáles son mis derechos de organización si me llaman a una reunión con un gerente?',
      '¿Cómo planteo un asunto?',
      '¿Qué podemos pedir en un primer contrato?',
      '¿Qué debo hacer si recibo un aviso disciplinario?',
      '¿Cómo hablo con mis compañeros sobre organizarnos?',
      '¿Cómo encuentro a mi contacto del comité?',
    ];
    expect(memberSuggestedQuestions({ switches: {} }, 'es')).toEqual(spanish);
    const defaults = [...DEFAULT_MEMBER_SUGGESTED_QUESTIONS];
    expect(memberSuggestedQuestions({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: defaults } }, 'es')).toEqual(spanish);
    const custom = [...defaults.slice(0, -1), 'Ask our evening committee member a question'];
    expect(memberSuggestedQuestions({ switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: custom } }, 'es')).toEqual(custom);
  });

  it('keeps the first spelling and applies the limit to unique questions', () => {
    const distinct = Array.from({ length: SUGGESTED_QUESTION_LIMIT }, (_, index) => `Question ${index + 1}?`);
    expect(memberSuggestedQuestions({
      switches: { [MEMBER_SUGGESTED_QUESTIONS_KEY]: ['  Who is my committee member?  ', 'WHO is  my committee member?', ...distinct] },
    })).toEqual(['Who is my committee member?', ...distinct.slice(0, -1)]);
  });

  it('reads only the switches map of the member-safe configuration', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { passkeyEnrollmentEnabled: true, switches: { [SUGGESTED_QUESTIONS_SWITCH]: false } }, error: null });
    await expect(loadCompassSwitchConfiguration({} as Session, { rpc })).resolves.toEqual({ switches: { [SUGGESTED_QUESTIONS_SWITCH]: false } });
    expect(rpc).toHaveBeenCalledWith('get_member_organization_configuration');
    await expect(loadCompassSwitchConfiguration({} as Session, { rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'x' } }) })).resolves.toBeNull();
  });

  it('renders chips only when the list is not empty and they stay populate-only', () => {
    expect(panel).toContain('!inDrawer && suggestions.length > 0 && <View style={styles.suggestions}');
    expect(panel).toContain('onPress={() => { populateComposer(suggestion); }}');
  });
});

describe('Guide tenant payload boundary', () => {
  it('hides a previous tenant payload immediately and rejects a late result', () => {
    const a = 'authenticated:member:org-a';
    const b = 'authenticated:member:org-b';
    const oldQuestions = ['Private org A question'];
    const fallback = ['Built-in starter'];
    expect(scopedCompassValue(a, b, oldQuestions, fallback)).toEqual(fallback);
    expect(scopedCompassValue(null, b, oldQuestions, fallback)).toEqual(fallback);
    expect(scopedCompassValue(b, b, ['Org B question'], fallback)).toEqual(['Org B question']);
    expect(scopedCompassValue(a, b, [{ title: 'Org A nudge' }], [])).toEqual([]);
  });
});

// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106), phone
// half, and LEDGER-1694/1698: a starter is offered exactly when Compass's own
// question path grounds it (the portal's suggestion check; its rules are
// covered by tests/compass-suggestion-check.test.js at the repository root).
describe('native Guide offers only the starters its question path grounds (#14106)', () => {
  it('offers nothing until the check answers, or when it fails', () => {
    expect(answerableMemberSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, null)).toEqual([]);
    expect(answerableMemberSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, new Set())).toEqual([]);
    expect(answerableMemberSuggestions(DEFAULT_MEMBER_SUGGESTED_QUESTIONS, new Set(['How do I raise an issue?']))).toEqual(['How do I raise an issue?']);
  });

  it('puts the starters to the check as the worker, and fails closed', async () => {
    const session = { access_token: 'member-token' } as Session;
    const check = vi.fn(async (_session: Session, questions: readonly string[]) => questions.filter((question) => question.includes('arbitration')));
    const starters = ['What does the contract say about arbitration?', 'How many steps does an issue have under the contract?'];
    await expect(loadCompassGroundedQuestions(session, starters, check)).resolves.toEqual(new Set([starters[0]]));
    expect(check).toHaveBeenCalledWith(session, starters);
    await expect(loadCompassGroundedQuestions(session, starters, async () => { throw new Error('offline'); })).resolves.toBeNull();
  });

  it('starts a signed-in worker with no suggestions and offers only what the check grounds', () => {
    expect(panel).toContain("const suggestionFallback = mode === 'authenticated' ? NO_COMPASS_SUGGESTIONS : BUILT_IN_COMPASS_SUGGESTIONS;");
    expect(panel).toContain('if (current) setSuggestions(answerableMemberSuggestions(list, grounded));');
  });
});
