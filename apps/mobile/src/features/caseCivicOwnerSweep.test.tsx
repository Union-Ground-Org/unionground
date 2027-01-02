// @vitest-environment jsdom
// Part A of record 9254: extracted without changing assertions from businessOwnerSweep.test.tsx
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Four operational controls and three case command owners; transport-only factory cases remain B.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestGeneration } from '../lib/requestGeneration';

const app = vi.hoisted(() => ({
  mode: 'authenticated', session: { user: { id: 'owner-a' }, access_token: 'fixture-a' },
  organizationID: 'org-a' as string | null, dashboard: { member: { chapterID: 'chapter-a' } } as { member: { chapterID: string } } | null,
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], authorizedRoles: ['admin'],
  assuranceUnavailable: false, resumeDraftReads: { dashboard: true, memberships: true, staff: true },
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ userId: app.session.user.id }) }));
import * as business from '../lib/useBusinessWriter';
import { useRequestGeneration } from '../lib/useRequestGeneration';

type Control = { path: string; component: string; state: string; initial: string };
const controls: Control[] = [
{
    "path": "apps/mobile/src/features/CaseRowTopicCards.tsx",
    "component": "useSetting",
    "state": "busy",
    "initial": "false"
  }
];
const owners = [
['src/features/CaseStewardAssignment.tsx', 'Assignment'],
['src/features/CoordinatorCaseWritesCard.tsx', 'CoordinatorCaseWritesCard']
];
type Slot = [unknown, (value: unknown) => void];
function initializer(path: string, component: string, state: string): string {
  const relative = path.replace(/^apps\/mobile\//, '');
  const base: string | undefined = process.env.C264_OWNER_TEST_BASE_SHA;
  const text: string = base ? execFileSync('git', ['show', `${base}:apps/mobile/${relative}`], { encoding: 'utf8' })
    : readFileSync(resolve(process.cwd(), relative), 'utf8');
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = base && component === 'Assignment' && !text.includes('function Assignment(') ? 'CaseStewardAssignment' : component;
  let found: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === declaration && node.body) {
      for (const statement of node.body.statements) if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const name = declaration.name;
          if ((ts.isArrayBindingPattern(name) && name.elements[0]?.getText(file) === state)
            || (ts.isIdentifier(name) && name.text === state)) found = declaration.initializer;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file); if (!found) throw new Error(`Missing production declaration: ${component}.${state}`);
  return ts.transpileModule(`const initialize = () => (${found.getText(file)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
}
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(app, { mode: 'authenticated', organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' } },
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], authorizedRoles: ['admin'], assuranceUnavailable: false,
    resumeDraftReads: { dashboard: true, memberships: true, staff: true } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('pending operational state remains held for the composing person', () => {
  it.each(controls.filter(row => row.state !== 'acceptedWrite'))('$component.$state stays held across retirement until its own settlement', async row => {
    const code = initializer(row.path, row.component, row.state);
    const read = new Function('useBusinessState', 'useBusinessRequestState', 'requests', 'controls', `${code}\nreturn initialize();`) as
      (state: typeof business.useBusinessState, scoped: unknown, requests: RequestGeneration, controls: RequestGeneration) => Slot;
    let value: unknown; let set: Slot[1] = () => {};
    let requests: RequestGeneration;
    function Probe() {
      requests = business.useBusinessRequests({});
      [value, set] = read(business.useBusinessState, Reflect.get(business, 'useBusinessRequestState'), requests, requests);
      return createElement('button', { disabled: Boolean(value) }, 'Submit');
    }
    const render = async () => { await act(async () => root.render(createElement(Probe))); };
    const active = row.initial === 'false' ? true : 'request-in-flight';
    const idle = row.initial === 'false' ? false : row.initial === "''" ? '' : null;
    await render(); await act(async () => set(active)); const oldSet = set; const oldTicket = requests!.capture();
    const ready = { ...app };
    Object.assign(app, { mode: 'booting', organizationID: null, dashboard: null, chapterMemberships: [], authorizedRoles: [],
      resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    await render(); expect(oldTicket.isCurrent()).toBe(true); expect(value).toBe(active);
    Object.assign(app, ready); await render(); expect(value).toBe(active);
    app.chapterMemberships = [{ chapterID: 'chapter-b', selected: true }]; await render();
    expect(oldTicket.isCurrent()).toBe(false);
    expect(value, `${row.component}.${row.state} released an unfinished write`).toBe(active);
    expect(host.querySelector('button')?.disabled).toBe(true);
    await act(async () => oldSet(idle));
    expect(value, 'its own settled write must release the composing person').toBe(idle);
    expect(host.querySelector('button')?.disabled).toBe(false);
  });
});

describe('every repaired request key ignores transport object renewal', () => {
  it.each(owners)('%s %s keeps its ticket through checking and renewal', async (path, component) => {
    const code = initializer(path!, component!, 'requests');
    const read = new Function('useRequestGeneration', 'useBusinessRequests', 'writer', 'api', 'caseID', `${code}\nreturn initialize();`) as
      (generation: typeof useRequestGeneration, businessGeneration: typeof business.useBusinessRequests, writer: object, api: object | null, caseID: string) => RequestGeneration;
    let requests: RequestGeneration;
    function Probe() {
      requests = read(useRequestGeneration, business.useBusinessRequests,
        { userId: app.mode === 'authenticated' ? app.session.user.id : null }, app.mode === 'authenticated' ? {} : null, 'case-a');
      return null;
    }
    const render = async () => { await act(async () => root.render(createElement(Probe))); };
    await render(); const ticket = requests!.capture(); const ready = { ...app };
    Object.assign(app, { mode: 'booting', organizationID: null, dashboard: null, chapterMemberships: [], authorizedRoles: [],
      resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    await render(); expect(ticket.isCurrent(), `${component} retired the same person's request`).toBe(true);
    Object.assign(app, ready); await render(); expect(ticket.isCurrent()).toBe(true);
    app.chapterMemberships = [{ chapterID: 'chapter-b', selected: true }]; await render(); expect(ticket.isCurrent()).toBe(false);
  });
});
