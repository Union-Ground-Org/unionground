// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { act, createElement, useMemo, useState, type PropsWithChildren, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ values: new Map<string, string>(), getItemAsync: vi.fn(), setItemAsync: vi.fn(), announce: vi.fn(() => () => {}) }));
// The page's keyboard reveal, and each laid-out View's onLayout, by its node.
// A View's ref gets a measurable stand-in for its host node, through one
// wrapper per ref, as stable as the ref itself, so a re-render is not
// mistaken for an unmount. Its measurement reports the host's index, so a
// test can tell which block a reveal target measures.
type Measured = { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void };
const keyboard = vi.hoisted(() => {
  const layouts = new Map<unknown, () => void>();
  const latest = new Map<unknown, (() => void) | undefined>();
  const wrappers = new Map<unknown, (node: HTMLDivElement | null) => void>();
  const hosts: HTMLDivElement[] = [];
  return {
    reveal: vi.fn<(target: unknown) => void>(), release: vi.fn<(target: unknown) => void>(), layouts, hosts,
    attach: (ref: (node: Measured | null) => void, onLayout?: () => void) => {
      latest.set(ref, onLayout);
      let wrapper = wrappers.get(ref);
      if (!wrapper) {
        wrapper = (node) => {
          if (!node) {
            ref(null);
            return;
          }
          if (!hosts.includes(node)) hosts.push(node);
          ref({ measureInWindow: (measure) => measure(0, hosts.indexOf(node), 0, 0) });
          layouts.set(node, () => latest.get(ref)?.());
        };
        wrappers.set(ref, wrapper);
      }
      return wrapper;
    },
  };
});
vi.mock('../components/ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => keyboard }));
const locale = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', chapterTerm: undefined as string | undefined }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: locale.language }) }));
vi.mock('../services/memberSwitches', () => ({
  useMemberChapterLabel: (active: boolean) => active ? locale.chapterTerm : undefined,
}));
vi.mock('expo-secure-store', () => ({ ...native, WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex'),
}));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => native.announce }));
vi.mock('../theme/ThemeProvider', async () => {
  const { themePalette } = await import('../theme/tokens');
  return { useTheme: () => themePalette['union-ground'] };
});
vi.mock('react-native', () => ({
  StyleSheet: { create: <T>(value: T) => value },
  View: ({ children, accessibilityRole, accessibilityLabel, accessibilityElementsHidden, ref, onLayout }: PropsWithChildren<{ accessibilityRole?: string; accessibilityLabel?: string;
    accessibilityElementsHidden?: boolean; ref?: (node: Measured | null) => void; onLayout?: () => void }>) =>
    createElement('div', { role: accessibilityRole, 'aria-label': accessibilityLabel, 'aria-hidden': accessibilityElementsHidden ? 'true' : undefined,
      ref: ref ? keyboard.attach(ref, onLayout) : undefined }, children),
  Text: ({ children, accessibilityRole }: PropsWithChildren<{ accessibilityRole?: string }>) =>
    createElement('span', { role: accessibilityRole }, children),
  TextInput: ({ value, onChangeText, accessibilityLabel, accessibilityHint, maxLength, editable, onFocus, onBlur }: {
    value: string; onChangeText: (value: string) => void; accessibilityLabel: string; accessibilityHint?: string; maxLength?: number;
    editable: boolean; onFocus: () => void; onBlur: () => void;
  }) => createElement('input', { value, 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, maxLength, disabled: !editable, onFocus, onBlur,
    onInput: (event) => onChangeText(event.currentTarget.value) }),
}));
vi.mock('../components/ui', () => ({
  Body: ({ children, accessibilityRole }: PropsWithChildren<{ accessibilityRole?: string }>) => createElement('p', { role: accessibilityRole }, children),
  Heading: ({ children }: PropsWithChildren) => createElement('h3', {}, children),
}));
vi.mock('../components/PressableScale', () => ({
  PressableScale: ({ children, accessibilityLabel, accessibilityRole, accessibilityState, onPress, disabled, onFocus, onBlur }: PropsWithChildren<{
    accessibilityLabel: string; accessibilityRole: string; accessibilityState: { selected?: boolean; disabled?: boolean }; onPress: () => void;
    disabled?: boolean; onFocus: () => void; onBlur: () => void;
  }>) => createElement('button', { 'aria-label': accessibilityLabel, role: accessibilityRole,
    'aria-checked': accessibilityState.selected, 'aria-disabled': accessibilityState.disabled, onClick: onPress, disabled, onFocus, onBlur }, children),
}));

import { WorkFilterButton, WorkFilterPresetsCard } from './WorkFilterPresetsCard';
import { DockContext, type DockContent, type KeyboardDock } from '../components/keyboardDockContext';
import { WorkFilterPresets, workFilterScopeKey } from '../services/workFilterPresets';

const scope = workFilterScopeKey({ backend: 'https://test.example', account: 'test-account', organization: 'test-org', chapter: 'test-chapter' });
let host: HTMLDivElement;
let root: Root;

// Screen's keyboard dock, drawn as a plain box: the actions a docked block
// hands it show there (#11096).
function TestDock({ children }: PropsWithChildren) {
  const [content, setContent] = useState<{ owner: object; node: DockContent } | null>(null);
  const dock = useMemo<KeyboardDock>(() => ({
    show: (owner, node) => setContent((current) => (node === null ? (current?.owner === owner ? null : current) : { owner, node })),
    heightRef: { current: 64 },
    subscribe: () => () => undefined,
  }), []);
  return createElement(DockContext.Provider, { value: dock }, children, content ? createElement('div', { 'data-testid': 'dock' }, content.node.notice, content.node.actions) : null);
}
function Harness({ identity = scope }: { identity?: string }) {
  const [query, setQuery] = useState('');
  return createElement(TestDock, null,
    createElement('input', { 'aria-label': 'Filter campaign work', value: query, onInput: (event) => setQuery(event.currentTarget.value) }),
    createElement(WorkFilterButton, { label: 'Reset filter', onPress: () => setQuery('') }),
    identity ? createElement(WorkFilterPresetsCard, { key: identity, scope: identity, query, onQuery: setQuery }) : null);
}
async function render(identity = scope) { await act(async () => { root.render(createElement(Harness, { identity })); }); }
function control(label: string): HTMLElement {
  const element = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Missing control: ${label}`);
  return element;
}
async function type(label: string, value: string) {
  await act(async () => {
    const input = control(label) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function click(label: string) { await act(async () => { control(label).click(); }); }

beforeEach(() => {
  locale.language = 'en';
  locale.chapterTerm = undefined;
  keyboard.reveal.mockClear(); keyboard.release.mockClear(); keyboard.layouts.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.values.clear(); native.announce.mockClear();
  native.getItemAsync.mockReset().mockImplementation(async (key: string) => native.values.get(key) ?? null);
  native.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => { native.values.set(key, value); });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('native saved-filter controls with the real preference store', () => {
  it.each<{ language: 'en' | 'es'; label: string; hint: string; near: string; full: string }>([
    { language: 'en', label: 'Saved filter name', hint: 'Up to 32 characters. Pasted text beyond the limit is cut.',
      near: '26 of 32 characters', full: 'Limit reached: 32 characters.' },
    { language: 'es', label: 'Nombre del filtro guardado', hint: 'Hasta 32 caracteres. Si pegas más, se recorta lo que sobra.',
      near: '26 de 32 caracteres', full: 'Llegó al límite de 32 caracteres.' },
  ])('explains the filter name limit before typing in $language', async ({ language, label, hint, near, full }) => {
    locale.language = language;
    await render();
    const name = control(label);
    expect(name.getAttribute('aria-description')).toBe(hint);
    expect(host.textContent).toContain(hint);
    expect(name.getAttribute('maxlength')).toBe('32');
    expect(host.textContent).not.toContain(near);
    await type(label, 'a'.repeat(26));
    expect(host.textContent).toContain(near);
    await type(label, 'a'.repeat(32));
    expect(Array.from(host.querySelectorAll('[role="alert"]'), (node) => node.textContent)).toContain(full);
  });

  it.each<{ language: 'en' | 'es'; group: string; help: string; apply: string }>([
    { language: 'en', group: 'Saved shop-work filters', help: 'Personal to this account and shop on this device. Apply a filter to the current shop list.', apply: 'Apply Campaign follow-up' },
    { language: 'es', group: 'Filtros guardados del trabajo de la campaña', help: 'Estos filtros son solo para esta cuenta y esta campaña en este dispositivo. Aplica un filtro a la lista de la campaña actual.', apply: 'Aplicar Campaign follow-up' },
  ])('explains which saved filters are shown without altering their names in $language', async ({ language, group, help, apply }) => {
    locale.language = language;
    locale.chapterTerm = 'Shop';
    native.getItemAsync.mockResolvedValueOnce(JSON.stringify({ version: 1, presets: [{ name: 'Campaign follow-up', query: 'todo' }] }));
    await render();
    expect(host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(group);
    expect(host.textContent).toContain(help);
    expect(control(apply)).toBeTruthy();
  });

  it('uses Spanish when saving, applying, renaming, archiving and restoring a filter', async () => {
    locale.language = 'es';
    await render();
    expect(host.querySelector('h3')?.textContent).toBe('Filtros guardados · 0/5');
    await type('Filter campaign work', 'todo');
    await type('Nombre del filtro guardado', 'Open');
    await click('Guardar filtro actual');
    expect(control('Seleccionado: Open').getAttribute('aria-checked')).toBe('true');
    expect(native.announce).toHaveBeenCalledWith('Filtro guardado.');
    await click('Reset filter');
    await click('Aplicar Open');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('todo');
    await click('Cambiar nombre de Open');
    await click('Cancelar cambio de nombre');
    await click('Cambiar nombre de Open');
    expect(control('Nuevo nombre para Open').getAttribute('aria-description'))
      .toBe('Hasta 32 caracteres. Si pegas más, se recorta lo que sobra.');
    await type('Nuevo nombre para Open', 'In progress');
    await click('Guardar nuevo nombre');
    expect(control('Seleccionado: In progress')).toBeTruthy();
    await click('Archivar In progress');
    expect(host.querySelector('[role="radio"]')).toBeNull();
    expect(native.announce).toHaveBeenCalledWith('Filtro archivado.');
    await click('Mostrar filtros archivados');
    await click('Restaurar el filtro In progress');
    expect(control('Seleccionado: In progress')).toBeTruthy();
    expect(native.announce).toHaveBeenCalledWith('Filtro restaurado.');
  });

  it('announces a Spanish load failure and retries without changing the current filter', async () => {
    locale.language = 'es';
    native.getItemAsync.mockRejectedValueOnce(new Error('device locked'))
      .mockResolvedValueOnce(JSON.stringify({ version: 1, presets: [{ name: 'Existing', query: 'todo' }] }));
    await render();
    const failure = 'No se pudieron recuperar los filtros guardados. Vuelve a intentarlo antes de cambiarlos. Aún puedes filtrar el trabajo de la campaña.';
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(failure);
    expect(native.announce).toHaveBeenCalledWith(failure);
    expect(control('Guardar filtro actual').getAttribute('aria-disabled')).toBe('true');
    await type('Filter campaign work', 'done');
    await click('Volver a cargar los filtros guardados');
    expect(control('Aplicar Existing').getAttribute('aria-checked')).toBe('false');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('done');
  });

  it('saves, resets, applies, renames, reloads and archives through the English controls', async () => {
    await render();
    await type('Filter campaign work', 'todo'); await type('Saved filter name', 'Open');
    await click('Save current filter');
    expect(control('Selected: Open').getAttribute('aria-checked')).toBe('true');
    await click('Reset filter');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('');
    await click('Apply Open');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('todo');
    await click('Rename Open'); await type('New name for Open', 'Remaining'); await click('Save new name');
    expect(control('Selected: Remaining')).toBeTruthy();
    await render(''); expect(host.textContent).not.toContain('Remaining');
    await render(); expect(control('Selected: Remaining')).toBeTruthy();
    await click('Archive Remaining');
    expect(host.textContent).not.toContain('Selected: Remaining');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('todo');
    expect(native.announce).toHaveBeenCalledWith('Filter archived.');
    await render(''); await render();
    await click('Show archived filters');
    await click('Reset filter');
    await click('Restore filter Remaining');
    expect(control('Apply Remaining')).toBeTruthy();
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('');
    expect(native.announce).toHaveBeenCalledWith('Filter restored.');
  });

  it('never restores an active query over typing while a preference read is late', async () => {
    let finish!: (raw: string) => void;
    native.getItemAsync.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    await render(); await type('Filter campaign work', 'typed before load');
    expect(control('Save current filter').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { finish(JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo' }] })); });
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('typed before load');
    expect(control('Apply Open').getAttribute('aria-checked')).toBe('false');
  });

  it('clears the active list on sign-out/revocation and rejects a late result from another scope', async () => {
    let finish!: (raw: string) => void;
    native.getItemAsync.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    await render(); await render(`${scope}-other-chapter`);
    await act(async () => { finish(JSON.stringify({ version: 1, presets: [{ name: 'Old campaign', query: 'todo' }] })); });
    expect(host.textContent).not.toContain('Old campaign');
    await type('Filter campaign work', 'done'); await type('Saved filter name', 'New campaign'); await click('Save current filter');
    await render(''); expect(host.textContent).not.toContain('New campaign');
    expect(host.querySelector('[aria-label="Saved filter name"]')).toBeNull();
  });

  it('announces invalid storage and failed saves while preserving the current filter', async () => {
    native.getItemAsync.mockResolvedValueOnce('{obsolete');
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No saved filter was applied');
    await type('Filter campaign work', 'done'); await type('Saved filter name', 'Finished');
    native.setItemAsync.mockRejectedValueOnce(new Error('locked'));
    await click('Save current filter');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('could not be updated');
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('done');
    expect(host.textContent).not.toContain('Filter saved.');
    expect(host.querySelector('[role="radio"]')).toBeNull();
  });

  it('keeps saving disabled after a read failure until Retry restores existing filters', async () => {
    native.getItemAsync.mockRejectedValueOnce(new Error('device locked'))
      .mockResolvedValueOnce(JSON.stringify({ version: 1, presets: [{ name: 'Existing', query: 'todo' }] }));
    await render();
    await type('Filter campaign work', 'done'); await type('Saved filter name', 'New');
    expect(control('Save current filter').getAttribute('aria-disabled')).toBe('true');
    await click('Save current filter');
    expect(native.announce).toHaveBeenCalledWith('Retry saved filters');
    expect((control('Saved filter name') as HTMLInputElement).value).toBe('New');
    expect(native.setItemAsync).not.toHaveBeenCalled();
    await click('Retry saved filters');
    expect(control('Apply Existing')).toBeTruthy();
    expect((control('Filter campaign work') as HTMLInputElement).value).toBe('done');
    expect(control('Save current filter').getAttribute('aria-disabled')).toBe('false');
    await click('Save current filter');
    expect(JSON.parse([...native.values.values()][0]!)).toEqual({ version: 1,
      presets: [{ name: 'Existing', query: 'todo' }, { name: 'New', query: 'done' }] });
  });

  it.each<{ language: 'en' | 'es'; show: string; remove: string; cancel: string; warning: string;
    confirm: string; message: string; restore: string }>([
    { language: 'en', show: 'Show archived filters', remove: 'Permanently delete Old', cancel: 'Cancel',
      warning: 'This filter cannot be restored afterward.', confirm: 'Confirm permanent deletion',
      message: 'Archived filter permanently deleted.', restore: 'Restore filter Old' },
    { language: 'es', show: 'Mostrar filtros archivados', remove: 'Eliminar Old para siempre', cancel: 'Cancelar',
      warning: 'Después no podrás restaurar este filtro.', confirm: 'Confirmar eliminación permanente',
      message: 'Filtro archivado eliminado para siempre.', restore: 'Restaurar el filtro Old' },
  ])('requires permanent deletion confirmation in $language', async (copy) => {
    const store = new WorkFilterPresets(scope);
    await store.load(); await store.change('save', 'Old', 'todo'); await store.change('archive', 'Old');
    locale.language = copy.language;
    await render(); await click(copy.show); await click(copy.remove);
    expect(host.textContent).toContain(copy.warning);
    await click(copy.cancel);
    expect(control(copy.restore)).toBeTruthy();
    await click(copy.remove); await click(copy.confirm);
    expect(host.querySelector(`[aria-label="${copy.restore}"]`)).toBeNull();
    expect(native.announce).toHaveBeenCalledWith(copy.message);
    const reopened = new WorkFilterPresets(scope);
    await reopened.load();
    expect(reopened.getSnapshot().archived).toEqual([]);
  });
});

// UX-UNIONGROUND-NATIVE-CHAPTER-TASKS-KEYBOARD-COVERS-SAVE-CURRENT-FILTER-20261130:
// iOS lifts only the focused name field, so Save current filter stayed under
// the keyboard. The field now asks the page to lift its whole block; the
// scroll that clears the keyboard is proved in keyboardRevealBlocks.test.ts.
describe('the saved-filter name keeps its Save button above the keyboard', () => {
  async function focus(label: string) { await act(async () => { control(label).focus(); }); }
  async function blur(label: string) { await act(async () => { control(label).blur(); }); }
  // The host box of the block the latest reveal target measures.
  function revealedBlock(): HTMLElement {
    expect(keyboard.reveal).toHaveBeenCalled();
    let index = -1;
    (keyboard.reveal.mock.lastCall![0] as Measured).measureInWindow((_x, y) => { index = y; });
    const block = keyboard.hosts[index];
    expect(block).toBeInstanceOf(HTMLElement);
    return block!;
  }

  it.each<{ language: 'en' | 'es'; name: string; save: string; hint: string }>([
    { language: 'en', name: 'Saved filter name', save: 'Save current filter', hint: 'Up to 32 characters.' },
    { language: 'es', name: 'Nombre del filtro guardado', save: 'Guardar filtro actual', hint: 'Hasta 32 caracteres.' },
  ])('lifts the name with $save in $language, its limit line read above it', async ({ language, name, save, hint }) => {
    locale.language = language;
    await render();
    await type('Filter campaign work', 'todo');
    await type(name, 'Open');
    expect(keyboard.reveal).not.toHaveBeenCalled();
    await focus(name);
    const block = revealedBlock();
    const target = keyboard.reveal.mock.lastCall![0];
    expect(block.contains(control(name))).toBe(true);
    expect(block.contains(control(save))).toBe(true);
    // The limit line sits above the field, outside the lifted block, so the
    // block stays short enough to fit above the keyboard at the largest text.
    expect(block.textContent).not.toContain(hint);
    const limitLine = Array.from(host.querySelectorAll('p'), (node) => node).find((node) => node.textContent?.startsWith(hint));
    expect(limitLine!.compareDocumentPosition(control(name)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The filter field and the list of saved filters above stay where they are.
    expect(block.contains(control('Filter campaign work'))).toBe(false);
    await blur(name);
    expect(keyboard.release).toHaveBeenCalledExactlyOnceWith(target);
    // Lifting only scrolls: the button still saves when pressed.
    await click(save);
    const stored = new WorkFilterPresets(scope);
    await stored.load();
    expect(stored.getSnapshot().presets).toEqual([{ name: 'Open', query: 'todo' }]);
  });

  it('lifts Save new name and Cancel rename, and lifts again when the block grows while focused', async () => {
    native.getItemAsync.mockResolvedValueOnce(JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo' }, { name: 'Done', query: 'done' }] }));
    await render();
    await click('Rename Open');
    await focus('New name for Open');
    const block = revealedBlock();
    const target = keyboard.reveal.mock.lastCall![0];
    expect(block.contains(control('Save new name'))).toBe(true);
    expect(block.contains(control('Cancel rename'))).toBe(true);
    // A refusal appears under the button with the keyboard still up: the
    // block's new layout lifts it again so the reason is not hidden either.
    await type('New name for Open', 'Done');
    await click('Save new name');
    expect(block.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => { keyboard.layouts.get(block)!(); });
    expect(keyboard.reveal).toHaveBeenCalledTimes(2);
    expect(keyboard.reveal).toHaveBeenLastCalledWith(target);
    await blur('New name for Open');
    await act(async () => { keyboard.layouts.get(block)!(); });
    expect(keyboard.reveal).toHaveBeenCalledTimes(2);
  });
});

// UX-UNIONGROUND-NATIVE-LARGEST-TEXT-SHORT-IPHONE-ACTION-STAYS-UNDER-KEYBOARD-20261130:
// when the page reports that lifting could not clear Save (the largest text
// on a short iPhone, with the counter shown), Save docks on the keyboard.
describe('the saved-filter name docks Save on the keyboard when the page cannot lift it clear', () => {
  async function focus(label: string) { await act(async () => { control(label).focus(); }); }
  async function blur(label: string) { await act(async () => { control(label).blur(); }); }
  const dock = () => host.querySelector<HTMLElement>('[data-testid="dock"]');
  async function liftLeavesItCovered() {
    const target = keyboard.reveal.mock.lastCall![0] as Measured & { onLift: (clear: boolean) => void };
    await act(async () => { target.onLift(false); });
  }

  it.each<{ language: 'en' | 'es'; name: string; save: string }>([
    { language: 'en', name: 'Saved filter name', save: 'Save current filter' },
    { language: 'es', name: 'Nombre del filtro guardado', save: 'Guardar filtro actual' },
  ])('docks $save, saves from the dock and gives it back on blur in $language', async ({ language, name, save }) => {
    locale.language = language;
    await render();
    await type('Filter campaign work', 'todo');
    await type(name, 'a'.repeat(30));
    await focus(name);
    expect(dock()).toBeNull();
    await liftLeavesItCovered();
    const docked = dock()!.querySelector<HTMLElement>(`[aria-label="${save}"]`);
    expect(docked).not.toBeNull();
    // The page's own Save is hidden from screen readers while it is docked.
    expect(host.querySelector(`[aria-label="${save}"]`)!.closest('[aria-hidden="true"]')).not.toBeNull();
    await act(async () => { docked!.click(); });
    const stored = new WorkFilterPresets(scope);
    await stored.load();
    expect(stored.getSnapshot().presets).toEqual([{ name: 'a'.repeat(30), query: 'todo' }]);
    await blur(name);
    expect(dock()).toBeNull();
    expect(host.querySelector(`[aria-label="${save}"]`)!.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('docks Save new name and Cancel rename while renaming', async () => {
    native.getItemAsync.mockResolvedValueOnce(JSON.stringify({ version: 1, presets: [{ name: 'Open', query: 'todo' }] }));
    await render();
    await click('Rename Open');
    await focus('New name for Open');
    await liftLeavesItCovered();
    expect(dock()!.querySelector('[aria-label="Save new name"]')).not.toBeNull();
    const cancel = dock()!.querySelector<HTMLElement>('[aria-label="Cancel rename"]')!;
    await act(async () => { cancel.click(); });
    expect(host.querySelector('[aria-label="New name for Open"]')).toBeNull();
    expect(dock()!.querySelector('[aria-label="Cancel rename"]')).toBeNull();
  });
});
