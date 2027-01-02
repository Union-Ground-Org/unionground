// Part A of record 9254: extracted without changing assertions from businessAcceptedContinuations.test.ts
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Shared settlement, address acceptance and topic save/read separation only.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { saveThenReload } from './caseRowTopicModel';

import { completeBusinessOperation } from '../lib/useBusinessWriter';
import { createRequestGeneration } from '../lib/requestGeneration';

function callback(path: string, container: string, name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let scope: ts.Node | undefined;
  function find(node: ts.Node) { if (ts.isFunctionDeclaration(node) && node.name?.text === container) scope = node; else ts.forEachChild(node, find); }
  find(tree);
  let expression = '';
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0]!.getText(tree) : node.initializer.getText(tree);
    ts.forEachChild(node, visit);
  }
  if (!scope) throw new Error(container);
  visit(scope);
  if (!expression) throw new Error(name);
  return runInNewContext(ts.transpile(`(${expression})`, { target: ts.ScriptTarget.ES2022 }), { operate: (active: unknown, work: () => Promise<void>) => completeBusinessOperation({ current: false }, active, false, () => {}, work), mounted: { current: true }, confirmedOwner: { workspace: 'scope-a' }, requests: createRequestGeneration(), settleBusinessWrite, checkBusinessContinuation, BUSINESS_SAVED_STALE, ...context }) as (...args: unknown[]) => Promise<unknown>;
}
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: vi.fn() }));

const writer = (proof: 'current' | 'changed' | 'unavailable') => ({ check: async () => proof, isCurrent: async () => proof === 'current' });
const identity = (text: string) => text;

describe('accepted writes and three-state proof', () => {

  it('checks scope again after the Auth await, before any accepted continuation', async () => {
    let release!: () => void; let current = true;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const accepted = vi.fn(); const refresh = vi.fn();
    const pending = settleBusinessWrite({ check: async () => { await hold; return 'current'; } }, { current: () => current, accepted, refresh, stale: vi.fn() });
    current = false; release(); await pending;
    expect(accepted).not.toHaveBeenCalled(); expect(refresh).not.toHaveBeenCalled();
  });
  it('keeps acceptance when Auth throws and when a subsequent read fails', async () => {
    for (const authThrows of [true, false]) {
      const accepted = vi.fn(); const stale = vi.fn(); const refresh = vi.fn(async () => { throw new Error('read unavailable'); });
      await settleBusinessWrite({ check: async () => { if (authThrows) throw new Error('Auth unavailable'); return 'current'; } }, { accepted, stale, refresh });
      expect(accepted).toHaveBeenCalledOnce(); expect(stale).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledTimes(authThrows ? 0 : 1);
    }
  });

  it.each<'current' | 'unavailable' | 'changed'>(['current', 'unavailable', 'changed'])('shared settlement retains acceptance on %s and gates reads', async (proof) => {
    const accepted = vi.fn(); const stale = vi.fn(); const refresh = vi.fn();
    await settleBusinessWrite(writer(proof), { accepted, stale, refresh });
    expect(accepted).toHaveBeenCalledTimes(proof === 'changed' ? 0 : 1);
    expect(stale).toHaveBeenCalledTimes(proof === 'unavailable' ? 1 : 0);
    expect(refresh).toHaveBeenCalledTimes(proof === 'current' ? 1 : 0);
  });

  it('case-topic unavailable proof is a saved choice with a failed reread, never a synthetic successful reread', async () => {
    const load = vi.fn(); const setting = vi.fn(); const failure = vi.fn();
    const run = callback('./CaseRowTopicCards.tsx', 'useSetting', 'change', {
      writer: writer('unavailable'), key: 'case', busy: false, setting: { value: false, note: 'private' }, generation: { current: 1 },
      setBusy: vi.fn(), setFailure: failure, setSetting: setting, save: async () => {}, load, saveThenReload,
    });
    await run(true); expect(load).not.toHaveBeenCalled(); expect(setting).toHaveBeenCalledWith({ value: true, note: 'private' }); expect(failure).toHaveBeenCalledWith('reload');
  });

});
