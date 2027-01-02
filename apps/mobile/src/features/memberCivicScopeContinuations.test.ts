vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: vi.fn() }));
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { businessHandlerContext } from '../testing/businessHandlerContext';
// Family 2 (member/civic) of part B, record 9254: extracted without changing assertions from businessScopeContinuations.test.ts
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Only Part B families retained; all selected cases keep their original assertions. Part A cases already shipped independently.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createRequestGeneration } from '../lib/requestGeneration';

// Run the actual source callbacks with held transport replies. Scope retirement
// is the same request generation used by the mounted components; no duplicate
// implementation of their continuation rules is under test.
function callback(path: string, container: string, name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const scope = tree.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === container);
  let expression = '';
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) {
      expression = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0]!.getText(tree) : node.initializer.getText(tree);
    }
    ts.forEachChild(node, visit);
  }
  if (!scope) throw new Error(container);
  visit(scope);
  if (!expression) throw new Error(name);
  return runInNewContext(ts.transpile(`(${expression})`, { target: ts.ScriptTarget.ES2022 }), businessHandlerContext({ reads: { current: 0 }, checkBusinessContinuation, requests: createRequestGeneration(), ...context }, container)) as (...args: unknown[]) => Promise<void>;
}
function deferred() {
  let resolve!: (value?: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('confirmed census continuation families', () => {

  it.each(['request', 'toggleStep', 'markRead'])('accepted %s stays acknowledged when proof is unavailable', async (name) => {
    let data = { lessons: [{ id: 'lesson', steps: ['one'], completedSteps: [] as number[], requestStatus: null as string | null }], broadcasts: [{ id: 'lesson', readAt: null as string | null }] };
    const read = vi.fn(); const success = vi.fn();
    const action = callback('./LiveLivedInScreens.tsx', name === 'markRead' ? 'LiveChapterScreen' : 'LiveRightsScreen', name, {
      writer: { check: async () => 'unavailable', isCurrent: async () => false }, captureAuthenticatedSessionGuard: () => () => true,
      practice: false,
      requestMobileSteward: async () => {}, saveMobileRightsProgress: async () => {}, markMobileBroadcastRead: async () => {},
      setBusy: vi.fn(), setError: vi.fn(), setData: (update: (current: typeof data) => typeof data) => { data = update(data); },
      loadMobileRightsHistory: read, loadMobileChapterHistory: read, haptics: { success },
    });
    if (name === 'toggleStep') await action(data.lessons[0], 0);
    else await action('lesson');
    if (name === 'request') expect(data.lessons[0]?.requestStatus).toBe('requested');
    if (name === 'toggleStep') expect(data.lessons[0]?.completedSteps).toEqual([0]);
    if (name === 'markRead') expect(data.broadcasts[0]?.readAt).toBeTruthy();
    expect(read).not.toHaveBeenCalled(); expect(success).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps a survey submitted when the parent refresh has no current proof (campaign survey: %s)', async (chapterSurvey) => {
    const accepted = vi.fn(); const updated = vi.fn(); const send = vi.fn(async () => {});
    const otherSend = vi.fn(async () => {});
    const survey = { id: 'survey' };
    const answers = { 'campaign-choice': 'option-1' };
    const writer = { isCurrent: async () => false };
    const run = callback('./LiveLivedInScreens.tsx', 'LiveSurveyCard', 'run', {
      writer, survey, answers, chapterSurvey, CHAPTER_SURVEY_QUESTION: 'campaign-choice',
      setBusy: vi.fn(), setNotice: vi.fn(), setAcceptedSubmit: accepted, onUpdated: updated,
      submitMobileSurveySession: chapterSurvey ? otherSend : send, submitMobileChapterSurvey: chapterSurvey ? send : otherSend,
      pruneHiddenAnswers: () => answers, haptics: { success: vi.fn() },
      // #9240 pull request D: the answers wait on the shared draft hook.
      held: { shown: true, pending: false, begin: () => ({ value: {}, key: 'attempt', settle: () => true }) }, baseline: {}, keptAfterSubmit: false, serverBasis: '{}', setAcknowledged: vi.fn(), SURVEY_FAILURE: { save: 'Not saved', submit: 'Not submitted' }, withReadDeadline: <T,>(request: Promise<T>) => request,
    });
    await run('submit');
    expect(send).toHaveBeenCalledExactlyOnceWith(writer, chapterSurvey ? survey : survey.id, chapterSurvey ? 'option-1' : answers);
    expect(otherSend).not.toHaveBeenCalled(); expect(accepted).toHaveBeenCalledWith(true); expect(updated).not.toHaveBeenCalled();
  });
});
