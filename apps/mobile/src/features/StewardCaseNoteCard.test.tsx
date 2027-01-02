import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
//, part 1: the note card on its own; it saves through
// steward_add_case_note. The case screen's own test (stewardCaseNote.screen)
// covers who gets it (the screen's assignment read) and the reloaded timeline.
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
  language: 'en' as 'en' | 'es',
  // The steward assignment read (member_cases): assigned, or not.
  assigned: true,
  deadlineMs: null as number | null,
  // The session writer refuses before sending (its own WriterSessionChanged).
  writerRefuses: false,
}));
// Record 15068: a shorter read deadline for the slow-save rows only; the save
// no longer uses it, so those rows would fail only on the old code.
type ReadDeadlineModule = typeof import('../lib/readDeadline');
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, port.deadlineMs ?? ms) };
});
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
//  PR E: the one signed-in fixture (src/testing/retainedDraftHarness),
// synced into the draft holder before each render as the provider does.
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language }) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#21152C', input: '#FFFFFF', border: '#827486', primary: '#3D2A4F', destructive: '#9A1B1B', appearance: 'light' }) }));
const assignmentRead = () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: port.assigned ? { id: 'case-1' } : null, error: null }) };
  return query;
};
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => { if (port.writerRefuses) throw new WriterSessionChanged(); return { rpc: port.rpc }; }, session?.user?.id ?? 'member-a'),  getSupabaseClient: () => ({ rpc: port.rpc, from: assignmentRead }) }));
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { StewardCaseNoteCard } from './StewardCaseNoteCard';
import { useAssignedStewardCase } from './useAssignedStewardCase';
import { useApp } from '../state/AppProvider';
import { boot, leaveChapter, leaveOrganization, mfa, otherAccount, restore, signIn, signOut, unconfirmReads } from '../testing/retainedDraftHarness';

let screen: Rendered | null = null;
const onSaved = vi.fn<(noteID: string | null) => Promise<'shown' | 'saved' | 'stale'>>();
const onRefresh = vi.fn<(noteID: string | null) => Promise<'shown' | 'saved' | 'stale'>>();
beforeEach(() => { signIn('chapter'); port.assigned = true; port.deadlineMs = null; port.writerRefuses = false; port.language = 'en'; port.rpc.mockResolvedValue({ data: { id: 'u2' }, error: null }); onSaved.mockResolvedValue('shown'); onRefresh.mockResolvedValue('shown'); });
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.rpc.mockReset(); onSaved.mockReset(); onRefresh.mockReset(); });

async function write(value: string, label = 'Issue note') {
  const input = getExposed(screen!.container, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it.each<['ios' | 'android', 'en' | 'es', string, string, string, string]>([
  ['ios', 'en', 'Issue note', 'Up to 4000 characters. Pasted text beyond the limit is cut.', '3200 of 4000 characters', 'Limit reached: 4000 characters.'],
  ['android', 'es', 'Nota del asunto', 'Hasta 4000 caracteres. Si pegas más, se recorta lo que sobra.', '3200 de 4000 caracteres', 'Llegó al límite de 4000 caracteres.'],
])('explains the issue note cap before typing on %s (%s)', async (platform, language, label, hint, near, full) => {
  setPlatform(platform);
  port.language = language;
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  const { container } = screen;
  const field = getExposed(container, label);
  expect(field.getAttribute('aria-description')).toBe(hint);
  expect(container.textContent).toContain(hint);
  expect(field.getAttribute('maxlength')).toBe('4000');
  expect(container.textContent).not.toContain(near);

  await write('a'.repeat(3200), label);
  expect(container.textContent).toContain(near);
  await write('a'.repeat(4000), label);
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('committee member issue note card on %s', (os) => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', "The worker, the committee member assigned to the issue, the campaign leads and committee members who cover the worker and, if the organization lets Guide read issue notes, the issue's campaign lead and people with the Advisor, Admin or campaign chair role can read this note.", 'See exactly who can read notes', 'Notes go into the issue history. The worker,'],
    ['es', 'Pueden leer esta nota: el trabajador, quien tenga el asunto asignado como miembro del comité,', 'Ver exactamente quién puede leer las notas', 'cada líder de campaña que cubre al trabajador'],
  ])('names who can read the note in one sentence, with the whole text behind one button, in %s', async (language, line, opener, whole) => {
    setPlatform(os);
    port.language = language;
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    const { container } = screen;
    expect(container.textContent).toContain(line);
    expect(container.textContent).not.toContain(whole);
    expect(getExposed(container, opener).getAttribute('aria-expanded')).toBe('false');
    await press(getExposed(container, opener));
    expect(getExposed(container, opener).getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain(line);
    expect(container.textContent).toContain(whole);
    await press(getExposed(container, opener));
    expect(container.textContent).not.toContain(whole);
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Issue note', 'Save issue note', 'Write a note of 1 to 4,000 characters.'],
    ['es', 'Nota del asunto', 'Guardar nota del asunto', 'Escribe una nota de 1 a 4,000 caracteres.'],
  ])('keeps Save and validation with the focused issue note in %s', async (language, fieldLabel, actionLabel, invalid) => {
    setPlatform(os);
    port.language = language;
    resetKeyboardReveal();
    screen = await render(h(RevealPage, null, h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh })));
    const { container } = screen;
    await focusField(getExposed(container, fieldLabel));
    expect(lastRevealedBlock().contains(getExposed(container, actionLabel))).toBe(true);
    await liftLeavesCovered();

    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter((name) => name === actionLabel)).toEqual([actionLabel]);
    await press(getExposed(dock!, actionLabel));
    expect(dock?.textContent).toContain(invalid);
    expect(port.rpc).not.toHaveBeenCalled();
    await write('Called the worker.', fieldLabel);
    await press(getExposed(dock!, actionLabel));
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('steward_add_case_note', { p_case_id: 'case-1', p_body: 'Called the worker.', p_occurred_on: null });
  });

  it('saves a trimmed note to the assigned issue and tells the screen', async () => {
    setPlatform(os);
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    await write('  Called the worker back about the overtime list.  ');
    await press(getExposed(screen.container, 'Save issue note'));
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('steward_add_case_note', { p_case_id: 'case-1', p_body: 'Called the worker back about the overtime list.', p_occurred_on: null });
    // The screen gets the saved note's id to look for in its reread.
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('u2');
    expect(screen.container.textContent).toContain('Issue note saved. It is in the issue timeline.');
  });
});

//  successor: no answer proves the note was not saved (a gateway can
// answer with any code or text after it committed), so a refusal code and an
// unnamed failure both keep the note locked as unconfirmed (Save again,
// Discard) instead of offering an ordinary Save.
it('keeps the draft locked as unconfirmed after a refusal code and after an unnamed failure', async () => {
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  await write('Met the supervisor.');
  port.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'case not found or not yours' } });
  await press(getExposed(screen.container, 'Save issue note'));
  expect(screen.container.textContent).toContain('We could not confirm this issue note was saved.');
  expect(screen.container.textContent).not.toContain('This issue is not assigned to you as committee member');
  port.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'statement timeout' } });
  await press(getExposed(screen.container, 'Save again'));
  expect(screen.container.textContent).toContain('We could not confirm this issue note was saved.');
  expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('Met the supervisor.');
  expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).disabled).toBe(true);
  expect(getExposed(screen.container, 'Save again')).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
});

// named each refusal the routine raises.  successor:
// none of them proves the note was not saved, so each locks it as unconfirmed
// in the profile's language and never says it was refused.
const refusals: ['en' | 'es', string, string][] = [
  ['en', 'committee member role and MFA required', 'Adding an issue note needs the committee role and two-step verification on this account, so the note was not saved.'],
  ['en', 'case not found or not yours', 'This issue is not assigned to you as committee member, so the note was not saved.'],
  ['en', 'step-up required', 'Sign in with your password to add an issue note. The note was not saved.'],
  ['en', 'sensitive-data-trusted-write-required', 'Your access to this issue was refused, so the note was not saved.'],
  ['es', 'committee member role and MFA required', 'Para agregar una nota al asunto se necesita el rol de miembro del comité y la verificación en dos pasos en esta cuenta, así que la nota no se guardó.'],
  ['es', 'case not found or not yours', 'Este asunto no te está asignado como miembro del comité, así que la nota no se guardó.'],
  ['es', 'step-up required', 'Inicia sesión con tu contraseña para agregar una nota al asunto. La nota no se guardó.'],
  ['es', 'sensitive-data-trusted-write-required', 'Se rechazó tu acceso a este asunto, así que la nota no se guardó.'],
];
it.each(refusals)('locks the note as unconfirmed on the %s refusal "%s", never naming it', async (language, reason, shown) => {
  port.language = language;
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  await write('Met the supervisor.', language === 'es' ? 'Nota del asunto' : 'Issue note');
  port.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: reason } });
  await press(getExposed(screen.container, language === 'es' ? 'Guardar nota del asunto' : 'Save issue note'));
  expect(screen.container.textContent).not.toContain(shown);
  expect(screen.container.textContent).toContain(language === 'es' ? 'No pudimos confirmar que esta nota del asunto se guardó.' : 'We could not confirm this issue note was saved.');
  expect(getExposed(screen.container, language === 'es' ? 'Guardar de nuevo' : 'Save again')).toBeTruthy();
  expect(getExposed(screen.container, language === 'es' ? 'Descartar' : 'Discard')).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
});

// A saved note whose reread fails is not claimed to be in
// the timeline; Refresh rereads without sending the note again.
it('says the timeline could not be updated when the reread fails, and rereads on Refresh', async () => {
  onSaved.mockResolvedValueOnce('stale');
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  await write('Issue meeting moved to Tuesday.');
  await press(getExposed(screen.container, 'Save issue note'));
  expect(screen.container.textContent).toContain('Issue note saved, but the issue timeline could not be updated.');
  expect(screen.container.textContent).not.toContain('It is in the issue timeline');
  expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
  await press(getExposed(screen.container, 'Refresh the issue'));
  expect(onSaved).toHaveBeenCalledExactlyOnceWith('u2');
  expect(onRefresh).toHaveBeenCalledExactlyOnceWith('u2');
  expect(port.rpc).toHaveBeenCalledTimes(1);
  expect(screen.container.textContent).toContain('Issue note saved. It is in the issue timeline.');
  expect(() => getExposed(screen!.container, 'Refresh the issue')).toThrow();
});

// R-9228: a reread that succeeds without the saved note (its
// timeline window does not reach it) says only that the note was saved, as
// the website does, and never that it is in the timeline.
it('says only that the note was saved when the reread does not show it', async () => {
  onSaved.mockResolvedValueOnce('saved');
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  await write('Issue meeting moved to Tuesday.');
  await press(getExposed(screen.container, 'Save issue note'));
  expect(screen.container.textContent).toContain('Issue note saved.');
  expect(screen.container.textContent).not.toContain('It is in the issue timeline');
  expect(() => getExposed(screen!.container, 'Refresh the issue')).toThrow();
});

it('names every reader of the note, as the screen\'s own notice does', async () => {
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  await press(getExposed(screen.container, 'See exactly who can read notes'));
  expect(screen.container.textContent).toContain("The worker, the committee member assigned to the issue and campaign leads who cover the worker can read them. Unless campaign leadership turns off committee access to issues, so can committee members who cover the worker");
  expect(screen.container.textContent).toContain("A campaign lead who covers the worker keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue. If the organization lets Guide read issue notes, people with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can also see the issue's three latest notes (the Advisor role only while it is not restricted).");
  expect(screen.container.textContent).not.toContain('So can people with the Advisor');
});

it('speaks Spanish for a Spanish profile', async () => {
  port.language = 'es';
  screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
  expect(screen.container.textContent).toContain('Agregar una nota al asunto');
  expect(getExposed(screen.container, 'Guardar nota del asunto')).toBeTruthy();
  await press(getExposed(screen.container, 'Ver exactamente quién puede leer las notas'));
  expect(screen.container.textContent).toContain('El trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador pueden leerlas. Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos');
  expect(screen.container.textContent).toContain('si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.');
});

//  pull request E (design R-9240D, row E): the unsent note waits in
// memory through a session check for the same person, place and hat, keyed by
// the case. The case screen unmounts the card while the session is checked
// and mounts it again, keyed afresh, once it holds the case; this host does
// the same (app/issue/[id].tsx is not edited).
function Host({ caseID }: { caseID: string }) {
  const { mode, dashboard } = useApp();
  return mode === 'authenticated' && dashboard ? h(StewardCaseNoteCard, { caseID, onSaved, onRefresh }) : null;
}
const noteField = () => screen!.container.querySelector('textarea[aria-label="Issue note"]');
async function check(change: () => void, caseID = 'case-1') {
  boot(); await screen!.rerender(h(Host, { caseID }));
  change(); await screen!.rerender(h(Host, { caseID }));
}

describe.each<'ios' | 'android'>(['ios', 'android'])('an issue note through a session check on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('comes back word for word for the same committee member on the same issue', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Called the worker back about the overtime list.');
    await check(restore);
    expect((noteField() as HTMLTextAreaElement).value).toBe('Called the worker back about the overtime list.');
    await press(getExposed(screen.container, 'Save issue note'));
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('steward_add_case_note', { p_case_id: 'case-1', p_body: 'Called the worker back about the overtime list.', p_occurred_on: null });
  });

  it('shows nothing it holds while the session is checked or the access reads are unconfirmed', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Held while checking.');
    boot(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(screen.container.textContent).not.toContain('Held while checking.');
    unconfirmReads(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect(noteField()).toBeNull();
    expect(screen.container.innerHTML).not.toContain('Held while checking.');
    restore(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect((noteField() as HTMLTextAreaElement).value).toBe('Held while checking.');
  });

  // Leaving the case for another discards its note.
  it('gives another issue nothing, and starts blank on returning to the first issue', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Only for issue one.');
    await check(restore, 'case-2');
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
    await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
    expect(screen.container.innerHTML).not.toContain('Only for issue one.');
  });

  it.each<[string, () => void]>([
    ['another account', otherAccount], ['another campaign', leaveChapter], ['another organization', leaveOrganization],
  ])('starts blank for %s', async (_name, change) => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Not for anyone else.');
    await check(change);
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
    expect(screen.container.innerHTML).not.toContain('Not for anyone else.');
  });

  it.each<[string, () => void]>([['sign-out', signOut], ['an MFA challenge', mfa]])('retires the note on %s', async (_name, change) => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Retired on the way out.');
    await check(change);
    restore(); await screen.rerender(h(Host, { caseID: 'case-1' }));
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
  });

  it('sends a note that was in flight at the check once, and comes back blank once it is saved', async () => {
    let answer!: (reply: { data: unknown; error: unknown }) => void;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('In flight at the check.');
    await press(getExposed(screen.container, 'Save issue note'));
    await check(restore);
    // Still sending: the field and Save stay locked; nothing can send it again.
    expect((noteField() as HTMLTextAreaElement).disabled).toBe(true);
    await press(getExposed(screen.container, 'Saving…'));
    await act(async () => { answer({ data: { id: 'u9' }, error: null }); });
    expect(port.rpc).toHaveBeenCalledTimes(1);
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
  });

  it('keeps a note answered with a refusal code after the check locked as unconfirmed', async () => {
    let answer!: (reply: { data: unknown; error: unknown }) => void;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Failed after the check.');
    await press(getExposed(screen.container, 'Save issue note'));
    await check(restore);
    await act(async () => { answer({ data: null, error: { code: '42501', message: 'case not found or not yours' } }); });
    expect((noteField() as HTMLTextAreaElement).value).toBe('Failed after the check.');
    expect((noteField() as HTMLTextAreaElement).disabled).toBe(true);
    expect(getExposed(screen.container, 'Save again')).toBeTruthy();
    expect(screen.container.textContent).not.toContain('This issue is not assigned to you as committee member');
  });

  it('returns the note as editable text when the session writer refuses before sending, after the check', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Refused before sending.');
    await check(restore);
    port.writerRefuses = true;
    await press(getExposed(screen.container, 'Save issue note'));
    expect(port.rpc).not.toHaveBeenCalled();
    expect((noteField() as HTMLTextAreaElement).value).toBe('Refused before sending.');
    expect((noteField() as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.container.textContent).toContain('Your issue note was not saved. Try again in a moment.');
    expect(() => getExposed(screen!.container, 'Save again')).toThrow();
  });

  // Ledger 551: two presses in one turn, before React draws Saving…, save once.
  it('saves once for two presses in the same turn', async () => {
    screen = await render(h(Host, { caseID: 'case-1' }));
    await write('Pressed twice.');
    const save = getExposed(screen.container, 'Save issue note');
    await act(async () => { save.click(); save.click(); });
    expect(port.rpc).toHaveBeenCalledTimes(1);
  });

  // Loss of access retires held work: the steward's assignment read on the
  // case screen answering that the case is no longer theirs.
  it('retires the note when the issue is no longer assigned to the committee member', async () => {
    let generation = 0;
    function Route() {
      const { mode, dashboard } = useApp();
      const { assignment } = useAssignedStewardCase('case-1', mode === 'authenticated' ? 'officer-a' : null, generation);
      return mode === 'authenticated' && dashboard && assignment === 'assigned' ? h(StewardCaseNoteCard, { key: `note-${generation}`, caseID: 'case-1', onSaved, onRefresh }) : null;
    }
    screen = await render(h(Route));
    await act(async () => { await Promise.resolve(); });
    await write('Reassigned away.');
    generation += 1; boot(); await screen.rerender(h(Route));
    port.assigned = false;
    generation += 1; restore(); await screen.rerender(h(Route));
    await act(async () => { await Promise.resolve(); });
    expect(noteField()).toBeNull();
    // Reassigned to the same steward later: the old note does not come back.
    port.assigned = true;
    generation += 1; await screen.rerender(h(Route));
    await act(async () => { await Promise.resolve(); });
    expect((noteField() as HTMLTextAreaElement).value).toBe('');
  });
});

// #9440: the note is a new row with no key. A save whose answer is
// lost may have gone through (record 15068: a slow save is no longer cut off
// at the read deadline; see "a slow case note" below): the note
// stays locked as unconfirmed with Save again and Discard, nothing sends it
// again on its own, and Save again sends it exactly once more.
const waitTask = (ms = 20) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
const noteWrites = () => port.rpc.mock.calls.filter(([name]) => name === 'steward_add_case_note').length;
describe.each<'ios' | 'android'>(['ios', 'android'])('an unconfirmed issue note on %s', (os) => {
  beforeEach(() => { setPlatform(os); });
  const lost = () => { port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } }); };
  // A PostgREST-shaped 403 answer carrying 42501, as the client reports it.
  const forbidden = { data: null, error: { code: '42501', message: 'permission denied for function', details: null, hint: null }, status: 403, statusText: 'Forbidden' };
  const postgrest = () => { port.rpc.mockResolvedValueOnce(forbidden); };
  const marked = () => { port.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'The account changed before this was sent.', details: 'writer_session_changed' } }); };
  it.each<[string, () => void]>([['a lost answer', lost], ['a PostgREST 403 carrying 42501', postgrest], ['an answer carrying the writer marker', marked]])('locks the note after %s, offers Save again and Discard, and sends once per press', async (_name, fail) => {
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    await write('May have been saved.');
    fail();
    await press(getExposed(screen.container, 'Save issue note'));
    await waitTask();
    expect(noteWrites()).toBe(1);
    const field = getExposed(screen.container, 'Issue note') as HTMLTextAreaElement;
    expect(field.value).toBe('May have been saved.');
    expect(field.disabled).toBe(true);
    expect(screen.container.textContent).toContain('We could not confirm this issue note was saved. Check the issue timeline first: saving it again may add it twice.');
    expect(screen.container.textContent).not.toContain('Your issue note was not saved.');
    // Nothing sends it again on its own.
    await waitTask();
    expect(noteWrites()).toBe(1);
    // Save again: exactly one more write; still unconfirmed when it is lost too.
    fail();
    await press(getExposed(screen.container, 'Save again'));
    await waitTask();
    expect(noteWrites()).toBe(2);
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).disabled).toBe(true);
    // Discard: the note goes and the field is editable again.
    await press(getExposed(screen.container, 'Discard'));
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).disabled).toBe(false);
    expect(noteWrites()).toBe(2);
  });
  it('saves on Save again once it is answered, and comes back blank', async () => {
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    await write('Second try lands.');
    lost();
    await press(getExposed(screen.container, 'Save issue note'));
    await press(getExposed(screen.container, 'Save again'));
    expect(noteWrites()).toBe(2);
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
    expect(screen.container.textContent).toContain('Issue note saved. It is in the issue timeline.');
  });
});

// After a lost answer the card looks in the timeline before anything is sent
// again: a note that is there is saved, and one that cannot be looked up waits.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('looking for a note whose answer was lost on %s in %s', (os, language) => {
  const words = language === 'es'
    ? { field: 'Nota del asunto', save: 'Guardar nota del asunto', again: 'Guardar de nuevo', done: 'Nota del asunto guardada. Está en la cronología del asunto.', absent: 'Volvimos a leer la cronología del asunto y la nota no está.', unread: 'no se pudo leer la cronología del asunto', first: 'Guardar de nuevo busca primero en la cronología del asunto' }
    : { field: 'Issue note', save: 'Save issue note', again: 'Save again', done: 'Issue note saved. It is in the issue timeline.', absent: 'We read the issue timeline again and the note is not there.', unread: 'the issue timeline could not be read', first: 'Save again looks in the issue timeline first' };
  const look = vi.fn<(body: string, known: readonly string[]) => Promise<{ noteID: string } | 'absent' | 'unread'>>();
  const finder = { known: vi.fn(() => ['u0', 'u1']), find: look };
  const field = () => getExposed(screen!.container, words.field) as HTMLTextAreaElement;
  beforeEach(async () => {
    setPlatform(os); port.language = language; look.mockReset(); finder.known.mockClear();
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh, finder }));
    await write('Called payroll.', words.field);
    port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
  });
  it('accepts a note that is in the timeline, and sends nothing more', async () => {
    look.mockResolvedValue({ noteID: 'found' });
    await press(getExposed(screen!.container, words.save));
    await waitTask();
    expect(noteWrites()).toBe(1);
    expect(look).toHaveBeenCalledExactlyOnceWith('Called payroll.', ['u0', 'u1']);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('found');
    expect(field().value).toBe('');
    expect(screen!.container.textContent).toContain(words.done);
  });
  it('says that the note is missing, looks once more on Save again, and then sends it', async () => {
    look.mockResolvedValue('absent');
    await press(getExposed(screen!.container, words.save));
    await waitTask();
    expect(screen!.container.textContent).toContain(words.absent);
    expect(field().disabled).toBe(true);
    await press(getExposed(screen!.container, words.again));
    await waitTask();
    expect(look).toHaveBeenCalledTimes(2);
    expect(noteWrites()).toBe(2);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('u2');
    expect(field().value).toBe('');
    // One list of known notes, from before the first send.
    expect(finder.known).toHaveBeenCalledTimes(1);
  });
  it('sends nothing while the timeline cannot be read, and finds the note once it can', async () => {
    look.mockResolvedValueOnce('unread').mockResolvedValueOnce('unread').mockResolvedValue({ noteID: 'found' });
    await press(getExposed(screen!.container, words.save));
    await waitTask();
    expect(screen!.container.textContent).toContain(words.unread);
    await press(getExposed(screen!.container, words.again));
    await waitTask();
    expect(noteWrites()).toBe(1);
    expect(field().value).toBe('Called payroll.');
    await press(getExposed(screen!.container, words.again));
    await waitTask();
    expect(noteWrites()).toBe(1);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('found');
    expect(field().value).toBe('');
  });
  // The gate on #15962: leaving the app to turn the network back on draws the
  // card again, and the card must still know which notes are older.
  it('still looks first on a card that a session check drew again', async () => {
    look.mockResolvedValue('unread');
    await press(getExposed(screen!.container, words.save));
    await waitTask();
    const route = (key: string) => h(StewardCaseNoteCard, { key, caseID: 'case-1', onSaved, onRefresh, finder });
    boot(); await screen!.rerender(route('checking'));
    restore(); await screen!.rerender(route('again'));
    await waitTask();
    expect(field().value).toBe('Called payroll.');
    expect(screen!.container.textContent).toContain(words.first);
    finder.known.mockReturnValue(['u0', 'u1', 'found']);
    look.mockResolvedValue({ noteID: 'found' });
    await press(getExposed(screen!.container, words.again));
    await waitTask();
    expect(look).toHaveBeenLastCalledWith('Called payroll.', ['u0', 'u1']);
    expect(noteWrites()).toBe(1);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('found');
    expect(field().value).toBe('');
    finder.known.mockReturnValue(['u0', 'u1']);
  });
});

// #9443: the session writer's refusal of Save again proves only that
// the retry was not sent; the first save may have committed. The note stays
// locked (unconfirmed line, Save again, Discard) with the refusal named beside
// it, and only a confirmed save or Discard releases it.
describe.each<'ios' | 'android'>(['ios', 'android'])('a refused Save again on an unconfirmed issue note on %s', (os) => {
  it('keeps the note locked and names the refusal; a later Save again sends it once', async () => {
    setPlatform(os);
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    await write('First save unconfirmed.');
    port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
    await press(getExposed(screen.container, 'Save issue note'));
    expect(noteWrites()).toBe(1);
    port.writerRefuses = true;
    await press(getExposed(screen.container, 'Save again'));
    expect(noteWrites()).toBe(1);
    const field = getExposed(screen.container, 'Issue note') as HTMLTextAreaElement;
    expect(field.value).toBe('First save unconfirmed.');
    expect(field.disabled).toBe(true);
    expect(screen.container.textContent).toContain('We could not confirm this issue note was saved.');
    expect(screen.container.textContent).toContain('Save again was refused before it was sent. The first save is still unconfirmed, so it stays locked.');
    expect(screen.container.textContent).not.toContain('Your issue note was not saved.');
    expect(getExposed(screen.container, 'Save again')).toBeTruthy();
    expect(getExposed(screen.container, 'Discard')).toBeTruthy();
    port.writerRefuses = false;
    await press(getExposed(screen.container, 'Save again'));
    expect(noteWrites()).toBe(2);
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
  });
});

// Record 15068: a note waits for its answer with no read deadline, as on the
// website. One slower than the deadline is saved once, never locked as
// unconfirmed, and the field comes back blank.
describe.each<'ios' | 'android'>(['ios', 'android'])('a slow issue note on %s', (os) => {
  it('saves it once with no unconfirmed lock', async () => {
    setPlatform(os);
    let answer!: (reply: { data: unknown; error: unknown }) => void;
    port.rpc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    port.deadlineMs = 5;
    screen = await render(h(StewardCaseNoteCard, { caseID: 'case-1', onSaved, onRefresh }));
    await write('Slow to answer.');
    await press(getExposed(screen.container, 'Save issue note'));
    await waitTask(40);
    expect(screen.container.textContent).not.toContain('We could not confirm this issue note was saved.');
    await act(async () => { answer({ data: { id: 'u7' }, error: null }); });
    await waitTask();
    expect(noteWrites()).toBe(1);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith('u7');
    expect(screen.container.textContent).toContain('Issue note saved. It is in the issue timeline.');
    expect(screen.container.textContent).not.toContain('We could not confirm this issue note was saved.');
    expect((getExposed(screen.container, 'Issue note') as HTMLTextAreaElement).value).toBe('');
  });
});
