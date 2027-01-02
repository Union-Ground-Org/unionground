import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MEMBER_IMPORT_FIELDS } from '../../../../src/features/memberOperations/contract.js';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Record #16162: the website's member import on the phones. A lost answer
// never uploads twice, and the rows live for one sign-in, in memory only.
const signOut = vi.hoisted(() => ({ cleanups: [] as (() => Promise<void>)[] }));
vi.mock('./attachments', () => ({ registerProtectedExportCleanup: (cleanup: () => Promise<void>) => { signOut.cleanups.push(cleanup); return () => undefined; } }));

import {
  chooseImportFile, discardImportRun, IMPORT_FIELDS, importRun, listImportBatches, mapImportColumn, mappingProblems, startOverImport, uploadImport,
} from './memberImport';

type Call = { name: string; args: Record<string, unknown> };
const calls: Call[] = [];
let answer: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown };
const writer = stubSessionWriter(() => ({ rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data: null, error: null, status: 200, ...answer(name, args) }; } }));
const yes = () => true;
const file = (rows: number) => ['Email,Phone,Phone sharing,Shoe size', ...Array.from({ length: rows }, (_, index) => `person${index}@example.org,617-555-01${String(index % 90).padStart(2, '0')},shared,9`)].join('\n');
const choose = (text: string, scope = 'a') => chooseImportFile(scope, async () => ({ filename: 'members.csv', text }));
const stages = () => calls.filter((call) => call.name === 'stage_member_operations_import');

beforeEach(() => {
  discardImportRun();
  calls.length = 0;
  let id = 0;
  answer = (name) => (name === 'stage_member_operations_import' ? { data: { id: `batch-${++id}` } } : { data: null });
});

describe('the chosen file', () => {
  it('takes the columns it knows and leaves the others out', async () => {
    await choose(file(2));
    expect(importRun()).toMatchObject({ picking: false, problem: null, mapping: { email: 'email', phone: 'phone', phone_sharing: 'phone_sharing', shoe_size: '' } });
    expect(mappingProblems(importRun()!.mapping)).toEqual([]);
    mapImportColumn('a', 'email', '');
    expect(mappingProblems(importRun()!.mapping)).toEqual([{ code: 'identity', fields: ['member_id', 'email'] }]);
    expect(await uploadImport('a', writer, yes)).toBe(false);
    expect(calls).toEqual([]);
  });

  it('says why a file cannot be used, and keeps the last one when the picker is closed', async () => {
    await choose('Email,Phone');
    expect(importRun()?.problem).toEqual({ reason: 'csvMissingRows', limit: undefined });
    await choose(file(6001));
    expect(importRun()?.problem).toEqual({ reason: 'tooManyRows', count: 6001, max: 6000 });
    await chooseImportFile('a', async () => { throw new Error('No such file'); });
    expect(importRun()?.problem).toEqual({ reason: 'unreadable' });
    // A file from a spreadsheet program that is not UTF-8 never reaches a member's record.
    await choose('email,department\nada@example.org,Administraci\uFFFDn');
    expect(importRun()).toMatchObject({ file: null, problem: { reason: 'csvEncoding' } });
    await choose(file(1));
    await chooseImportFile('a', async () => null);
    expect(importRun()).toMatchObject({ picking: false, file: { filename: 'members.csv' } });
  });

  it('sends nothing while a phone needs a fix', async () => {
    await choose('email,phone\nada@example.org,12');
    expect(await uploadImport('a', writer, yes)).toBe(false);
    expect(calls).toEqual([]);
  });

  it('is dropped for another person and at sign-out, also while it is being chosen', async () => {
    await choose(file(1));
    discardImportRun('a');
    expect(importRun()).not.toBeNull();
    discardImportRun('b');
    expect(importRun()).toBeNull();
    let finish!: (value: { filename: string; text: string }) => void;
    const picking = chooseImportFile('a', () => new Promise((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(signOut.cleanups).toHaveLength(1);
    await signOut.cleanups[0]!();
    finish({ filename: 'late.csv', text: file(1) });
    await picking;
    expect(importRun()).toBeNull();
  });
});

describe('the upload', () => {
  it('sends only the mapped columns, in batches of 500 that keep the row numbers', async () => {
    await choose(file(501));
    expect(await uploadImport('a', writer, yes)).toBe(true);
    expect(stages().map(({ args }) => [args.p_kind, args.p_filename, (args.p_rows as unknown[]).length])).toEqual([
      ['member', 'members.csv [1-500]', 500], ['member', 'members.csv [501-501]', 1],
    ]);
    expect((stages()[0]!.args.p_rows as unknown[])[0]).toEqual({ email: 'person0@example.org', phone: '617-555-0100', phone_sharing: 'shared' });
    expect(new Set(stages().map(({ args }) => args.p_idempotency_key)).size).toBe(2);
    expect(importRun()).toMatchObject({ file: null, upload: null, uploaded: ['batch-1', 'batch-2'] });
  });

  it('asks the server after a lost answer and does not send a kept batch again', async () => {
    await choose(file(1));
    answer = () => ({ error: { message: 'Failed to fetch', code: '' } });
    expect(await uploadImport('a', writer, yes)).toBe(false);
    expect(importRun()).toMatchObject({ failure: 'unconfirmed', upload: { uncertain: true } });
    // Nothing may be started over while a batch may be there.
    startOverImport('a');
    expect(importRun()?.upload).not.toBeNull();
    const [key] = stages().map(({ args }) => args.p_idempotency_key);
    answer = (name, args) => (name === 'get_member_operations_import_batch_for_key' && args.p_idempotency_key === key ? { data: { id: 'kept', state: 'uploaded' } } : { error: { code: 'XX000' } });
    expect(await uploadImport('a', writer, yes)).toBe(true);
    expect(stages()).toHaveLength(1);
    expect(importRun()?.uploaded).toEqual(['kept']);
  });

  it('sends the same batch under the same key when the server never got it', async () => {
    await choose(file(1));
    answer = () => ({ error: { message: 'Failed to fetch', code: '' } });
    await uploadImport('a', writer, yes);
    answer = (name) => (name === 'stage_member_operations_import' ? { data: { id: 'second' } } : { data: null });
    expect(await uploadImport('a', writer, yes)).toBe(true);
    expect(new Set(stages().map(({ args }) => args.p_idempotency_key)).size).toBe(1);
  });

  it('goes on after the batches that are there, and frees the file when a retry is refused', async () => {
    await choose(file(501));
    let sent = 0;
    answer = (name) => (name !== 'stage_member_operations_import' ? { data: null } : ++sent === 1 ? { data: { id: 'one' } } : { error: { code: '', message: 'Failed to fetch' } });
    await uploadImport('a', writer, yes);
    expect(importRun()?.upload?.batches.map((batch) => batch.id)).toEqual(['one', null]);
    answer = (name) => (name === 'stage_member_operations_import' ? { error: { code: '22023', message: 'import rows exceed the bounded allowlist' } } : { data: null });
    await uploadImport('a', writer, yes);
    expect(importRun()).toMatchObject({ failure: 'refused', uploading: false, upload: { uncertain: false } });
    startOverImport('a');
    expect(importRun()).toMatchObject({ file: null, upload: null, uploaded: ['one'] });
  });

  it('frees a refused file at once, names the demo, and gives up a batch removed meanwhile', async () => {
    await choose(file(1));
    answer = () => ({ error: { code: '42501', hint: 'shared-demo-practice-only', message: 'Shared demo attachments are practice only.' } });
    await uploadImport('a', writer, yes);
    expect(importRun()).toMatchObject({ failure: 'practice', upload: null, file: { filename: 'members.csv' } });
    answer = () => ({ error: { code: '', message: 'Failed to fetch' } });
    await uploadImport('a', writer, yes);
    answer = () => ({ data: { id: 'x', state: 'missing' } });
    await uploadImport('a', writer, yes);
    expect(importRun()).toMatchObject({ failure: 'gone', file: null, upload: null });
  });

  it('clears uncertain and unlocks Start over after another definite server refusal when nothing was kept', async () => {
    await choose(file(1));
    answer = (name) => (name === 'stage_member_operations_import' ? { error: { code: '22P05', message: 'unsupported Unicode escape sequence' } } : { data: null });
    await uploadImport('a', writer, yes);
    expect(importRun()).toMatchObject({ failure: 'refused', uploading: false, upload: null, file: { filename: 'members.csv' } });
    // After a first batch was kept, a 22P05 on the second batch clears uncertain so Start over opens.
    await choose(file(501));
    let sent = 0;
    answer = (name) => (name !== 'stage_member_operations_import' ? { data: null } : ++sent === 1 ? { data: { id: 'one' } } : { error: { code: '22P05', message: 'unsupported Unicode escape sequence' } });
    await uploadImport('a', writer, yes);
    expect(importRun()).toMatchObject({ failure: 'refused', uploading: false, upload: { uncertain: false } });
    startOverImport('a');
    expect(importRun()).toMatchObject({ file: null, upload: null, uploaded: ['one'] });
  });

  it('stops before the next batch when the sign-in changed', async () => {
    await choose(file(501));
    let signedIn = true;
    answer = () => { signedIn = false; return { data: { id: 'one' } }; };
    expect(await uploadImport('a', writer, () => signedIn)).toBe(false);
    expect(stages()).toHaveLength(1);
    expect(importRun()).toMatchObject({ uploading: false, upload: { uncertain: false } });
  });
});

it('lists worker uploads with their row errors, counted in the whole file, and never the server sentence', async () => {
  answer = () => ({ data: { nextCursor: { createdAt: '2026-12-24', id: 'z' }, items: [
    { id: 'a', kind: 'member', state: 'validated', filename: 'workers.csv [501-502]', rowCount: 2, validCount: 1, errorCount: 1, errors: [{ rowNumber: 2, field: 'job_title', code: 'too_long', message: 'Job title is limited to 4,000 characters' }] },
    { id: 'b', kind: 'grievance', state: 'uploaded' }, { id: 'c', kind: 'member', state: 'discarded' },
  ] } });
  expect(await listImportBatches(writer)).toEqual({ next: { createdAt: '2026-12-24', id: 'z' }, items: [
    { id: 'a', state: 'validated', filename: 'workers.csv [501-502]', rowCount: 2, validCount: 1, errorCount: 1, errors: [{ rowNumber: 502, field: 'job_title', code: 'too_long', limit: '4000' }] },
  ] });
  expect(IMPORT_FIELDS).toEqual(MEMBER_IMPORT_FIELDS);
  answer = () => ({ data: {} });
  await expect(listImportBatches(writer)).rejects.toThrow();
});
