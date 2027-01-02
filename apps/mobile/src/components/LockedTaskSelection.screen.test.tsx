// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { registerTaskAttachmentOwner, TaskDocumentHandoff } from '../lib/taskDocumentHandoff';
import { LockedTaskSelection } from './LockedTaskSelection';

const phone = vi.hoisted(() => ({ canUnlock: false, language: 'en' as 'en' | 'es' }));
vi.mock('../services/biometrics', () => ({ deviceCanConfirmOwner: async () => phone.canUnlock }));
vi.mock('./ui', async () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText(phone.language) }) };
});

let view: Rendered | undefined;
let unregister: () => void;
afterEach(async () => { unregister(); await view?.unmount(); });

async function locked(canUnlock = false, language: 'en' | 'es' = 'en') {
  phone.canUnlock = canUnlock;
  phone.language = language;
  const release = vi.fn(async (_file: string) => undefined);
  const owner = new TaskDocumentHandoff<string>(release);
  unregister = registerTaskAttachmentOwner(owner);
  owner.observe('person:login', 'org:chapter', 'authorized');
  owner.authorizeTasks(['private task', 'second']);
  owner.setOpen('private task', true);
  owner.setOpen('second', true);
  owner.observe('person:login', null, 'checking');
  owner.hold('private task', 'secret.pdf', { stem: 'August agenda' });
  owner.hold('second', 'other.pdf', { stem: 'Other' });
  await owner.releaseForSessionEnd('sign-out');
  let current = true;
  view = await render(h(LockedTaskSelection, { identity: 'person:login', captureCurrent: () => () => current }, 'Locked'));
  const container = view.container;
  expect(container.textContent).not.toMatch(/secret|private task|August|other/i);
  return { owner, release, container, replace: () => { current = false; },
    tap: (label: string) => press(getExposed(container, label)) };
}

it('offers no removal for a lock that can authenticate', async () => {
  const { container } = await locked(true);
  expect(container.textContent).toBe('Locked');
});

it('cancel retains the name and selection without revealing either', async () => {
  const { owner, release, tap, container } = await locked();
  await tap('Discard selection');
  expect(container.textContent).not.toMatch(/secret|private task|August|other/i);
  await tap('Cancel');
  expect(release).not.toHaveBeenCalled();
  owner.observe('person:login', 'org:chapter', 'authorized');
  owner.authorizeTasks(['private task']);
  expect(owner.restore('private task')).toEqual({ stem: 'August agenda' });
});

it('removes just the confirmed selection, leaving other tasks alone', async () => {
  const { owner, release, tap, container } = await locked(false, 'es');
  await tap('Descartar selección');
  await tap('Descartar');
  expect(container.textContent).toContain('Archivo eliminado');
  expect(release).toHaveBeenCalledTimes(1);
  expect(release.mock.calls[0]?.[0]).toBe('secret.pdf');
  owner.observe('person:login', 'org:chapter', 'authorized');
  owner.authorizeTasks(['private task', 'second']);
  expect(owner.restore('private task')).toBeNull();
  expect(owner.restore('second')).toEqual({ stem: 'Other' });
});

it.each(['change login', 'replace file', 'restore passcode', 'delete fails'])('does not lose work on %s', async (reason) => {
  const { owner, release, replace, tap, container } = await locked();
  await tap('Discard selection');
  if (reason === 'change login') replace();
  if (reason === 'replace file') owner.hold('private task', 'new.pdf', { stem: 'New' });
  if (reason === 'restore passcode') phone.canUnlock = true;
  if (reason === 'delete fails') release.mockRejectedValueOnce(new Error('private path'));
  release.mockClear();
  await tap('Discard');
  if (reason === 'delete fails') {
    expect(container.textContent).toContain('The file was not removed');
    expect(container.textContent).not.toContain('private path');
    expect(getExposed(container, 'Cancel')).toBeTruthy();
  } else expect(release).not.toHaveBeenCalled();
  expect(owner.restore('private task')).toBeNull();
  owner.observe('person:login', 'org:chapter', 'authorized');
  owner.authorizeTasks(['private task', 'second']);
  expect(owner.restore('private task')).toEqual({ stem: reason === 'replace file' ? 'New' : 'August agenda' });
});
