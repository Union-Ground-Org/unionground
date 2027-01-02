import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as SecureStore from 'expo-secure-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const values = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => values.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
  deleteItemAsync: vi.fn(async (key: string) => { values.delete(key); }),
}));

import { forgetPayMarks, payMarkSecureKey, readPayMark, savePayMark, type PayMarkOwner } from './payMark';

const USER = '0f6b2c7e-4c1d-4c55-9a51-6a2d0b7f9e10';
const KEY = `org.unionground.app.pay-mark-v1.${USER}`;
const owner: PayMarkOwner = { userID: USER, organizationID: 'org-1', practice: false };
const elsewhere: PayMarkOwner = { ...owner, organizationID: 'org-2' };
const A1 = { grade: 'A', stepNumber: 1 };
const B2 = { grade: 'B', stepNumber: 2 };

describe('REQ-UNIONGROUND-PAY-SCALE-MARK-MY-STEP-20261224 marks on this phone', () => {
  beforeEach(() => { values.clear(); vi.clearAllMocks(); });

  it('keeps one mark for each organization under the account, and removes the value with the last one', async () => {
    expect(payMarkSecureKey(USER)).toBe(KEY);
    await savePayMark(owner, A1);
    await savePayMark(elsewhere, B2);
    expect([...values.keys()]).toEqual([KEY]);
    expect(await readPayMark(owner)).toEqual(A1);
    expect(await readPayMark(elsewhere)).toEqual(B2);
    expect(await readPayMark({ ...owner, userID: 'someone-else' })).toBeNull();
    await savePayMark(owner, null);
    expect(await readPayMark(owner)).toBeNull();
    expect(await readPayMark(elsewhere)).toEqual(B2);
    await savePayMark(elsewhere, null);
    expect(values.size).toBe(0);
  });

  it('refuses a save the phone refuses and leaves the earlier mark', async () => {
    await savePayMark(owner, A1);
    vi.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('refused'));
    await expect(savePayMark(owner, B2)).rejects.toThrow('refused');
    expect(await readPayMark(owner)).toEqual(A1);
    vi.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
    await expect(savePayMark(owner, B2)).rejects.toThrow('locked');
    expect(await readPayMark(owner)).toEqual(A1);
  });

  it('reads damaged storage as no mark', async () => {
    for (const raw of ['{', '[]', '"A"', '{"org-1":{"grade":"A"}}', '{"org-1":{"grade":"","stepNumber":1}}']) {
      values.set(KEY, raw);
      expect(await readPayMark(owner)).toBeNull();
    }
  });

  it('forgets every organization at sign-out, after a save already under way', async () => {
    await savePayMark(elsewhere, B2);
    const late = savePayMark(owner, A1);
    await forgetPayMarks(USER);
    await late;
    expect(values.size).toBe(0);
    vi.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('kept'));
    await expect(forgetPayMarks(USER)).rejects.toThrow('kept');
    // The sign-out clean-up owns the delete and retries it while it is owed.
    const provider = readFileSync(join(import.meta.dirname, '../state/AppProvider.tsx'), 'utf8');
    expect(provider).toMatch(/purgeCaptures: async \(userID, isCurrent\) => \{[^}]*forgetPayMarks\(userID\)[^}]*purgeQuickCaptureForUser\(userID, isCurrent\)/u);
  });

  it('keeps a demo mark in memory only, gone once the visit ends', async () => {
    const visit: PayMarkOwner = { ...owner, practice: true };
    await savePayMark(visit, A1);
    expect(await readPayMark(visit)).toEqual(A1);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    await forgetPayMarks(USER);
    expect(await readPayMark(visit)).toBeNull();
  });
});
