// @vitest-environment jsdom
import { act, createElement as h, type FormEvent, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordChangeCard } from './PasswordChangeCard';
import { NEW_PASSWORD_MAX, NEW_PASSWORD_MIN, NEW_PASSWORD_RULE, NEW_PASSWORD_TOO_LONG, NEW_PASSWORD_TOO_SHORT } from '../../../../src/lib/passwordPolicy.js';

const api = vi.hoisted(() => ({
  updatePassword: vi.fn<(password: string, current: string) => Promise<void>>(),
  mode: 'authenticated' as 'authenticated' | 'booting' | 'preview' | 'signedOut',
  sessionRestricted: false,
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => api }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#111', border: '#333', input: '#fff', primary: '#111', destructive: '#900', appearance: 'light' }) }));
vi.mock('../components/ui', () => ({
  Card: ({ children }: PropsWithChildren) => h('section', null, children),
  Heading: ({ children }: PropsWithChildren) => h('h3', null, children),
  Body: ({ children }: PropsWithChildren) => h('p', null, children),
  Button: ({ label, disabled, busy, disabledReason, onPress }: { label: string; disabled?: boolean; busy?: boolean; disabledReason?: string; onPress: () => void }) =>
    h('button', { disabled: disabled || busy, 'data-disabled-reason': disabled && !busy ? disabledReason : undefined, onClick: onPress }, label),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: { announceForAccessibilityWithOptions: () => undefined },
  StyleSheet: { create: <T,>(styles: T) => styles },
  Pressable: ({ children, accessibilityLabel, onPress }: PropsWithChildren<{ accessibilityLabel: string; onPress: () => void }>) =>
    h('button', { 'aria-label': accessibilityLabel, onClick: onPress }, children),
  View: ({ children, accessibilityLiveRegion, nativeID }: PropsWithChildren<{ accessibilityLiveRegion?: string; nativeID?: string }>) => h('div', { role: accessibilityLiveRegion ? 'status' : undefined, id: nativeID }, children),
  Text: ({ children }: PropsWithChildren) => h('span', null, children),
  TextInput: ({ accessibilityLabel, accessibilityHint, editable, autoComplete, maxLength, value, onChangeText, secureTextEntry }: {
    accessibilityLabel: string; accessibilityHint?: string; editable: boolean; autoComplete: string; maxLength?: number; value: string; onChangeText: (value: string) => void; secureTextEntry?: boolean;
  }) => h('input', { 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, disabled: !editable, autoComplete, maxLength, value, type: secureTextEntry ? 'password' : 'text',
    onInput: (event: FormEvent<HTMLInputElement>) => onChangeText(event.currentTarget.value) }),
}));

let root: Root;
let host: HTMLDivElement;
const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label)!;
// The line that answers a press, not the match line under Confirm.
const OUTCOMES = ['Your password was changed.', 'The passwords do not match.'];
const outcomes = () => [...host.querySelectorAll('p')].filter(line => !line.closest('#password-match')
  && (OUTCOMES.includes(line.textContent ?? '') || line.textContent?.includes('could not be confirmed')));
const password = 'new local private passphrase 123';
async function fill(confirm = password) {
  const entries: Array<[string, string]> = [['Current password', 'old123'], ['New password', password], ['Confirm new password', confirm]];
  for (const [label, value] of entries) {
    await act(async () => { const input = field(label); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
  }
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  api.updatePassword.mockReset().mockResolvedValue(undefined);
  api.mode = 'authenticated'; api.sessionRestricted = false;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(h(PasswordChangeCard)));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('native password-change outcomes', () => {
  const unavailableModes: Array<'booting' | 'preview' | 'signedOut'> = ['booting', 'preview', 'signedOut'];
  it.each(unavailableModes)('keeps controls unavailable in %s mode', async mode => {
    api.mode = mode;
    await act(async () => root.render(h(PasswordChangeCard)));
    expect(host.textContent).toBe('');
    expect(api.updatePassword).not.toHaveBeenCalled();
  });

  it('keeps controls unavailable for a restricted session', async () => {
    api.sessionRestricted = true;
    await act(async () => root.render(h(PasswordChangeCard)));
    expect(host.textContent).toBe('');
  });

  it.each([true, false])('retains the request and success across USER_UPDATED revalidation (finish while booting=%s)', async finishWhileBooting => {
    let finish!: () => void;
    api.updatePassword.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await fill();
    await act(async () => button('Change password').click());
    // AppProvider clears protected rows and sets mode=booting on USER_UPDATED.
    // Account keeps this state owner mounted for the same session user.
    api.mode = 'booting';
    await act(async () => root.render(h(PasswordChangeCard)));
    expect(host.textContent).toBe('');
    if (finishWhileBooting) await act(async () => finish());
    api.mode = 'authenticated';
    await act(async () => root.render(h(PasswordChangeCard)));
    if (!finishWhileBooting) {
      expect(button('Changing…').disabled).toBe(true);
      await act(async () => finish());
    }
    expect(api.updatePassword).toHaveBeenCalledTimes(1);
    expect(outcomes()[0]?.textContent).toContain('Your password was changed.');
    expect(button('Change password').disabled).toBe(true);
    // Account keys the state owner by user ID, so another account gets no old
    // proof or result even when this screen remains in the navigation stack.
    await act(async () => root.render(h(PasswordChangeCard, { key: 'different-account' })));
    expect(outcomes()).toHaveLength(0);
    expect(field('Current password').value).toBe('');
  });

  // #12809 (android-steward-088): the rule is shown once, under New password;
  // both new-password fields still speak it as their hint.
  it('states the shared minimum once, under New password, before typing', () => {
    expect(host.textContent?.split(NEW_PASSWORD_RULE.en).length).toBe(2);
    expect(field('New password').parentElement?.parentElement?.textContent).toContain(NEW_PASSWORD_RULE.en);
    for (const label of ['New password', 'Confirm new password']) {
      expect(field(label).getAttribute('aria-description')).toBe(NEW_PASSWORD_RULE.en);
      expect(field(label).maxLength).toBe(256);
    }
    expect(field('Current password').getAttribute('autocomplete')).toBe('current-password');
    expect(field('Current password').hasAttribute('maxlength')).toBe(false);
    expect(button('Change password').disabled).toBe(true);
  });

  // #9458 (M2-1), the phone twin of the web fix for #9448: the button stays
  // unavailable while the new password misses the length rule, and the field
  // says why, to sight and to a screen reader, with the policy's numbers.
  it('says beside the new-password field why Change password stays unavailable', async () => {
    const reasonFor = (value: string) => {
      const reason = value.length < NEW_PASSWORD_MIN ? NEW_PASSWORD_TOO_SHORT.en : NEW_PASSWORD_TOO_LONG.en;
      return reason.replace('{count}', String(value.length));
    };
    const type = async (label: string, value: string) => {
      await act(async () => { const input = field(label); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    await type('Current password', 'old123');
    const short = 'p'.repeat(NEW_PASSWORD_MIN - 4);
    await type('New password', short);
    await type('Confirm new password', short);
    expect(button('Change password').disabled).toBe(true);
    expect(button('Change password').getAttribute('data-disabled-reason')).toBe(reasonFor(short));
    expect(field('New password').parentElement?.parentElement?.textContent).toContain(reasonFor(short));
    expect(field('New password').getAttribute('aria-description')).toBe(`${reasonFor(short)} ${NEW_PASSWORD_RULE.en}`);
    // One reason, beside the field it is about; the confirmation keeps its rule.
    expect(host.textContent?.split(reasonFor(short)).length).toBe(2);
    expect(field('Confirm new password').getAttribute('aria-description')).toBe(NEW_PASSWORD_RULE.en);
    const long = 'p'.repeat(NEW_PASSWORD_MAX + 1);
    await type('New password', long);
    expect(field('New password').parentElement?.parentElement?.textContent).toContain(reasonFor(long));
    for (const value of ['', 'p'.repeat(NEW_PASSWORD_MIN)]) {
      await type('New password', value);
      expect(host.textContent).not.toContain('Too short');
      expect(host.textContent).not.toContain('Too long');
      expect(field('New password').getAttribute('aria-description')).toBe(NEW_PASSWORD_RULE.en);
    }
  });

  // #12809 (ios-steward-245, android-member-304): each field can show what was
  // typed, and Confirm says whether it matches once it is as long.
  it('shows and hides each password and says when the confirmation matches', async () => {
    for (const label of ['Current password', 'New password', 'Confirm new password']) {
      expect(field(label).type).toBe('password');
      await act(async () => { host.querySelector<HTMLButtonElement>(`button[aria-label="Show password, ${label}"]`)!.click(); });
      expect(field(label).type).toBe('text');
      await act(async () => { host.querySelector<HTMLButtonElement>(`button[aria-label="Hide password, ${label}"]`)!.click(); });
      expect(field(label).type).toBe('password');
    }
    await fill(`${password}x`);
    expect(host.textContent).toContain('The passwords do not match.');
    await fill();
    expect(host.textContent).toContain('The passwords match.');
    expect(host.textContent).not.toContain('The passwords do not match.');
  });

  // Ledger 1359 (P2s on #13462): a failure clears once a field is edited, a
  // success or Dismiss hides every password again, and the match line is a
  // live region that is already there before its words change.
  it('clears a failure on the next edit and hides the passwords again after a change', async () => {
    await fill('another local private passphrase');
    await act(async () => button('Change password').click());
    expect(outcomes()[0]?.textContent).toBe('The passwords do not match.');
    await act(async () => { const input = field('Confirm new password'); input.value = password; input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(outcomes()).toHaveLength(0);
    expect(host.querySelector('#password-match')?.getAttribute('role')).toBe('status');
    expect(host.querySelector('#password-match')?.textContent).toBe('The passwords match.');
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Show password, New password"]')!.click(); });
    expect(field('New password').type).toBe('text');
    await fill();
    await act(async () => button('Change password').click());
    expect(host.textContent).toContain('Your password was changed.');
    expect(field('New password').type).toBe('password');
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Show password, Current password"]')!.click(); });
    await act(async () => button('Dismiss').click());
    expect(field('Current password').type).toBe('password');
  });

  it('hands Change password the first unmet rule as its reason', async () => {
    const reason = () => button('Change password').getAttribute('data-disabled-reason');
    const type = async (label: string, value: string) => {
      await act(async () => { const input = field(label); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    expect(reason()).toBe('Enter your current password to change it.');
    await type('Current password', 'old123');
    expect(reason()).toBe(NEW_PASSWORD_RULE.en);
    await type('New password', password);
    await type('Confirm new password', 'short');
    expect(reason()).toBe('The passwords do not match.');
    await type('Confirm new password', password);
    expect(button('Change password').disabled).toBe(false);
    expect(reason()).toBeNull();
  });

  it('rejects a mismatch without calling Auth', async () => {
    await fill('another local private passphrase');
    await act(async () => button('Change password').click());
    expect(api.updatePassword).not.toHaveBeenCalled();
    expect(outcomes()[0]?.textContent).toBe('The passwords do not match.');
  });

  it('serializes same-render presses and keeps a success until dismissal', async () => {
    let finish!: () => void;
    api.updatePassword.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await fill();
    await act(async () => { const submit = button('Change password'); submit.click(); submit.click(); });
    expect(api.updatePassword).toHaveBeenCalledTimes(1);
    expect(api.updatePassword).toHaveBeenCalledWith(password, 'old123');
    expect(field('Current password').disabled).toBe(true);
    await act(async () => finish());
    expect(outcomes()).toHaveLength(1);
    expect(outcomes()[0]?.textContent).toContain('Your password was changed.');
    expect(field('Current password').value).toBe('');
    await act(async () => root.render(h(PasswordChangeCard)));
    expect(host.textContent).toContain('Your password was changed.');
    expect(button('Change password').disabled).toBe(true);
    await act(async () => button('Dismiss').click());
    expect(outcomes()).toHaveLength(0);
    expect(field('New password').disabled).toBe(false);
  });

  it.each([new Error('Your password change could not be confirmed.'), 'unavailable'])('replaces a refused outcome with one success on retry (%s)', async error => {
    api.updatePassword.mockRejectedValueOnce(error);
    await fill();
    await act(async () => button('Change password').click());
    expect(host.textContent).toContain('could not be confirmed');
    expect(field('Current password').value).toBe('');
    await fill();
    await act(async () => button('Change password').click());
    expect(outcomes()).toHaveLength(1);
    expect(host.textContent).toContain('Your password was changed.');
    expect(host.textContent).not.toContain('could not be confirmed');
  });
});
