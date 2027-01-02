import { nativeUiText } from '../lib/nativeUiCopy';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  rpc: vi.fn(),
  opening: vi.fn(),
  from: vi.fn(),
  sensitive: vi.fn(),
}));

// The stand-in returns only the columns the code selects, as PostgREST does
// (ledger 1034), so a dropped column cannot pass unseen.
function query(data: unknown, error: { message?: string } | null = null, filters: unknown[][] = []) {
  const chain: Record<string, unknown> = {};
  let columns: string[] | null = null;
  for (const name of ['eq', 'is', 'limit', 'in']) chain[name] = (...args: unknown[]) => { filters.push([name, ...args]); return chain; };
  chain.select = (list: string) => { columns = list.split(',').map((column) => column.trim()); return chain; };
  const project = (value: unknown) => columns && value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => columns!.includes(key))) : value;
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => (
    Promise.resolve({ data: Array.isArray(data) ? data.map(project) : data, error }).then(resolve, reject)
  );
  return chain;
}

vi.mock('./supabase', () => ({
  getSupabaseClient: () => ({ rpc: (name: string, args: unknown): unknown => (name === 'record_member_file_opening' ? backend.opening(name, args) : backend.rpc(name, args)), from: backend.from }),
}));
vi.mock('../../../../src/lib/sensitiveContentApi.js', () => ({
  sensitiveContentRpc: backend.sensitive,
}));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://sample.unionground.example' } }));

import { stubSessionWriter } from '../testing/stubSessionWriter';
import {
  formatFormMoment,
  formatFormSubmittedAt,
  loadStewardFormReviewDetail,
  projectStewardFormRow,
  stewardFormApprovalBlock,
  stewardFormSignatureLines,
  type StewardFormReviewRow,
} from './stewardFormReview';

const submitted = '2026-11-01T15:04:00.000Z';

function row(overrides: Record<string, unknown> = {}): StewardFormReviewRow {
  const projected = projectStewardFormRow({
    id: 'f1',
    user_id: 'member-1',
    member_name: 'Marcus Greene',
    template_key: 'grievance',
    template_version: 3,
    status: 'submitted',
    submitted_at: submitted,
    answers: { summary: 'The posted schedule changed.', incident_date: '2026-10-30' },
    ...overrides,
  });
  if (!projected) throw new Error('row was not reviewable');
  return projected;
}

beforeEach(() => {
  backend.rpc.mockReset();
  backend.opening.mockReset().mockResolvedValue({ data: { ok: true, recorded: true }, error: null });
  backend.from.mockReset();
  backend.sensitive.mockReset();
  backend.from.mockImplementation((table: string) => table === 'member_form_cosigners' || table === 'member_profiles' ? query([]) : query([{
    key: 'grievance',
    version: 3,
    label_en: 'Workplace issue report',
    field_schema: {
      steps: [{
        title: { en: 'What happened' },
        fields: [
          { key: 'summary', type: 'text', label: { en: 'Summary', es: 'Resumen' } },
          { key: 'incident_date', type: 'date', label: { en: 'Incident date', es: 'Fecha del incidente' } },
        ],
      }],
    },
  }]));
  backend.rpc.mockResolvedValue({
    data: { filerSigned: true, attachments: [{ id: 'file-1', filename: 'schedule.pdf', scanCurrent: true, confirmedAt: '2026-11-01T15:00:00Z' }] },
    error: null,
  });
});

// #15997: the Steward reads who signed and when, in the website's words.
describe('the signature a committee member reads while reviewing', () => {
  const t = nativeUiText('en');
  const when = (value: string | null) => formatFormMoment(value, 'en', 'America/New_York');
  const lines = async (status: Record<string, unknown> | null, memberName = 'Hoa Dinh') => {
    backend.rpc.mockResolvedValueOnce(status ? { data: { attachments: [], ...status }, error: null } : { data: null, error: { code: '42501' } });
    return stewardFormSignatureLines(await loadStewardFormReviewDetail(row()), memberName, when, t);
  };
  const signed = { filerSigned: true, filerSignedAt: '2026-12-24T12:12:00.123456+00:00', signatureRequired: true, filerSignatureKind: 'drawn', filerTypedName: null };

  it('names the signer with date, time and zone, and says whether it was drawn or typed', async () => {
    expect(await lines(signed)).toEqual([
      'Signed by Hoa Dinh, Dec 24, 2026, 7:12 AM EST.',
      'The signature is drawn. The official filing copy (PDF) shows it once the form is approved.',
    ]);
    expect(await lines({ ...signed, filerSignatureKind: 'typed', filerTypedName: 'H. Dinh' })).toEqual([
      'Signed by Hoa Dinh, Dec 24, 2026, 7:12 AM EST.',
      'Signed by typing a name, not drawn: “H. Dinh” (account name: Hoa Dinh).',
    ]);
  });

  it('claims no time, kind or name the server did not give', async () => {
    expect(await lines({ filerSigned: true })).toEqual(['Signed by Hoa Dinh. The time of signing is not available.']);
    expect(await lines(signed, 'Worker')).toContain('Signed by a worker whose name is not available, Dec 24, 2026, 7:12 AM EST.');
  });

  it('says Not signed yet only where a signature is needed and the status was read', async () => {
    expect(await lines({ filerSigned: false, signatureRequired: true, filerSignedAt: '2026-12-24T12:12:00Z' })).toEqual(['Not signed yet.']);
    expect(await lines({ filerSigned: false, signatureRequired: false })).toEqual([]);
    expect(await lines(null)).toEqual(['The signature could not be checked right now.']);
  });

  it('uses the website\'s Spanish', async () => {
    backend.rpc.mockResolvedValueOnce({ data: { attachments: [], ...signed }, error: null });
    const detail = await loadStewardFormReviewDetail(row());
    expect(stewardFormSignatureLines(detail, 'Hoa Dinh', (value) => formatFormMoment(value, 'es', 'America/New_York'), nativeUiText('es'))).toEqual([
      expect.stringMatching(/^Firmado por Hoa Dinh, 24 dic 2026, 7:12 a\.\s?m\. EST\.$/u),
      'La firma está dibujada. La copia oficial de presentación (PDF) la muestra cuando el formulario está aprobado.',
    ]);
  });
});

describe('committee member form review content', () => {
  it('keeps a submitted form and an in-review form readable, and drops a draft', () => {
    const submittedRow = row();
    const reviewing = row({ id: 'f2', status: 'in_review', answers: { summary: 'Still open.' } });
    expect(projectStewardFormRow({ id: 'draft', status: 'draft', template_key: 'grievance', answers: { summary: 'private' } })).toBeNull();
    expect(submittedRow).toMatchObject({
      templateKey: 'grievance',
      templateLabel: 'Workplace issue report',
      templateVersion: 3,
      status: 'submitted',
      answers: { summary: 'The posted schedule changed.', incident_date: '2026-10-30' },
    });
    expect(reviewing.status).toBe('in_review');
    expect(formatFormSubmittedAt('2026-01-02 15:00:00.123456+00')).toBe('Submitted Jan 2, 2026, 10:00 AM EST');
    expect(formatFormSubmittedAt(null)).toBe('Submission time is not recorded.');
  });

  it('keeps registry labels and raw date values in one locale-free review snapshot', async () => {
    const submittedRow = row();
    const detail = await loadStewardFormReviewDetail(submittedRow);
    expect(detail.templateVersion).toBe(3);
    expect(detail.lines).toEqual([
      { key: 'summary', label: 'Summary', labelEs: 'Resumen', type: 'text', value: 'The posted schedule changed.' },
      { key: 'incident_date', label: 'Incident date', labelEs: 'Fecha del incidente', type: 'date', value: '2026-10-30' },
    ]);
    expect(detail.expectation).toMatchObject({ answers: { incident_date: '2026-10-30' } });
    const invalidDate = '2026-10-30T00:00:00Z';
    const invalid = await loadStewardFormReviewDetail(row({ answers: {
      summary: '2026-10-30', incident_date: invalidDate, unknown_field: '2026-02-12',
    } }));
    expect(invalid.lines).toEqual([
      { key: 'summary', label: 'Summary', labelEs: 'Resumen', type: 'text', value: '2026-10-30' },
      { key: 'incident_date', label: 'Incident date', labelEs: 'Fecha del incidente', type: 'date', value: invalidDate },
      { key: 'unknown_field', label: 'unknown field', value: '2026-02-12' },
    ]);
    expect(detail.attachments).toEqual([{ id: 'file-1', filename: 'schedule.pdf', scanCurrent: true, confirmed: true }]);
    expect(stewardFormApprovalBlock(detail)).toBeNull();
    expect(backend.rpc).toHaveBeenCalledWith('get_form_filing_status', { p_form_id: 'f1' });
    expect(backend.sensitive).not.toHaveBeenCalled();
  });

  // #11607: the opened review carries the registry's own Spanish name only
  // when the registry has one.
  // #9300: once versions are numbered per organization, another organization's
  // template can share the form's key and version; a form that names its
  // template scope reads only the registry row of that scope.
  it('reads the registry row of the scope the form names, and key and version alone when it names none', async () => {
    const registry = backend.from.getMockImplementation()!;
    const readWith = async (overrides: Record<string, unknown>) => {
      const filters: unknown[][] = [];
      backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
        key: 'grievance', version: 3, label_en: 'Workplace issue report', field_schema: { steps: [] },
      }], null, filters) : registry(table));
      await loadStewardFormReviewDetail(row(overrides));
      return filters;
    };
    expect(await readWith({ template_scope: 'org-b' })).toEqual([['eq', 'key', 'grievance'], ['eq', 'version', 3], ['eq', 'organization_id', 'org-b'], ['limit', 1]]);
    expect(await readWith({ template_scope: 'platform' })).toEqual([['eq', 'key', 'grievance'], ['eq', 'version', 3], ['is', 'organization_id', null], ['limit', 1]]);
    expect(await readWith({})).toEqual([['eq', 'key', 'grievance'], ['eq', 'version', 3], ['limit', 1]]);
  });

  it('carries the registry\'s Spanish template name, and none when the registry has none', async () => {
    const registry = backend.from.getMockImplementation()!;
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report', label_es: 'Reporte de asunto laboral', field_schema: { steps: [] },
    }]) : registry(table));
    const named = await loadStewardFormReviewDetail(row());
    expect(named).toMatchObject({ templateLabel: 'Workplace issue report', templateLabelEs: 'Reporte de asunto laboral' });
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report', label_es: 'forms.missing.title', field_schema: { steps: [] },
    }]) : registry(table));
    const rawKey = await loadStewardFormReviewDetail(row());
    expect(rawKey.templateLabel).toBe('Workplace issue report');
    expect(rawKey).not.toHaveProperty('templateLabelEs');
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report', label_es: 'forms.opt.cat_other', field_schema: { steps: [] },
    }]) : registry(table));
    expect(await loadStewardFormReviewDetail(row())).toMatchObject({ templateLabel: 'Workplace issue report', templateLabelEs: 'Otro' });
    backend.from.mockImplementation(registry);
    const unnamed = await loadStewardFormReviewDetail(row());
    expect(unnamed.templateLabel).toBe('Workplace issue report');
    expect(unnamed).not.toHaveProperty('templateLabelEs');
  });

  // #12250: an English catalogue key keeps its known Spanish when
  // the Spanish edition names a key the catalogue does not know.
  it('keeps a known English key\'s Spanish when the Spanish key is unknown', async () => {
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report',
      field_schema: { steps: [{ fields: [
        { key: 'summary', type: 'text', label: { en: 'forms.f.summary', es: 'forms.f.unknownSummary' } },
        { key: 'reason', type: 'radio', label: { en: 'Reason', es: 'Motivo' }, options: [
          { value: 'other', label: { en: 'forms.opt.cat_other', es: 'forms.opt.unknown' } },
        ] },
      ] }] },
    }]) : query([]));
    const detail = await loadStewardFormReviewDetail(row({ answers: { summary: 'Posted schedule', reason: 'other' } }));
    expect(detail.lines).toEqual([
      { key: 'summary', type: 'text', label: 'Issue summary', labelEs: 'Resumen del asunto', value: 'Posted schedule' },
      { key: 'reason', type: 'radio', label: 'Reason', labelEs: 'Motivo', value: 'other', options: [{ value: 'other', label: 'Other', labelEs: 'Otro' }] },
    ]);
  });

  // Ledger 1034: the opened review carries the registry's built-in mark, and
  // a custom template titled like a built-in carries none.
  it('marks the opened review built-in only from the registry row', async () => {
    const registry = backend.from.getMockImplementation()!;
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report', is_platform_seed: true, field_schema: { steps: [] },
    }]) : registry(table));
    expect(await loadStewardFormReviewDetail(row())).toMatchObject({ templateLabel: 'Workplace issue report', templateBuiltIn: true });
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report', is_platform_seed: false, field_schema: { steps: [] },
    }]) : registry(table));
    expect(await loadStewardFormReviewDetail(row())).toMatchObject({ templateLabel: 'Workplace issue report', templateBuiltIn: false });
  });

  // Ledger 1034: when the opened review's registry read
  // fails, it keeps the queue's verified name and mark for the same pinned
  // version; with no verified queue mark it reports the mark as unknown.
  it.each<[boolean | null | undefined, string, string | undefined, boolean | null]>([
    [true, 'Workplace issue report', undefined, true],
    [false, 'Weekend coverage', 'Cobertura de fin de semana', false],
    [undefined, 'Workplace issue report', undefined, null],
    [null, 'Workplace issue report', undefined, null],
  ])('keeps the queue\'s verified name when the opened review cannot read the registry (queue mark %s)', async (mark, label, labelEs, expected) => {
    const registry = backend.from.getMockImplementation()!;
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query(null, { message: 'permission denied' }) : registry(table));
    const queued = { ...row(), templateLabel: label, ...(labelEs ? { templateLabelEs: labelEs } : {}), templateBuiltIn: mark };
    const detail = await loadStewardFormReviewDetail(queued);
    expect(detail.templateBuiltIn).toBe(expected);
    expect(detail.templateLabel).toBe(typeof mark === 'boolean' ? label : 'Workplace issue report');
    expect(detail.templateLabelEs).toBe(typeof mark === 'boolean' ? labelEs : undefined);
  });

  it('retains authored registry choice labels and falls back to English when Spanish is absent', async () => {
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report',
      field_schema: { steps: [{ fields: [{
        key: 'reason', type: 'radio', label: { en: 'Reason', es: 'Motivo' }, options: [
          { value: 'shift', label: { en: 'Shift change', es: 'Cambio de turno' } },
          { value: 'pay', label: { en: 'Pay issue' } },
        ],
      }] }] },
    }]) : query([]));
    const detail = await loadStewardFormReviewDetail(row({ answers: { reason: 'shift' } }));
    expect(detail.lines).toEqual([{
      key: 'reason', type: 'radio', label: 'Reason', labelEs: 'Motivo', value: 'shift',
      options: [
        { value: 'shift', label: 'Shift change', labelEs: 'Cambio de turno' },
        { value: 'pay', label: 'Pay issue', labelEs: 'Pay issue' },
      ],
    }]);
  });

  it('resolves registry catalogue keys and keeps raw option values', async () => {
    backend.from.mockImplementation((table: string) => table === 'form_template_registry' ? query([{
      key: 'grievance', version: 3, label_en: 'Workplace issue report',
      field_schema: { steps: [{ fields: [{
        key: 'reason', type: 'select', label: 'forms.f.reason',
        options: [{ value: 1, label: 'forms.opt.continuous' }, { value: '1' }],
      }, {
        key: 'legacy_field', type: 'text', label: 'forms.f.retired',
      }] }] },
    }]) : query([]));
    const detail = await loadStewardFormReviewDetail(row({ answers: { reason: 1, legacy_field: 'Still shown' } }));
    expect(detail.lines).toEqual([
      {
        key: 'reason', type: 'select', label: 'Reason', labelEs: 'Motivo', value: 1,
        options: [{ value: 1, label: 'Continuous', labelEs: 'Continua' }, { value: '1', label: '1' }],
      },
      { key: 'legacy_field', type: 'text', label: 'legacy field', value: 'Still shown' },
    ]);
  });

  it('keeps static fallback field and option labels in both languages', async () => {
    backend.from.mockImplementation(() => query([]));
    const detail = await loadStewardFormReviewDetail(row({ template_key: 'alt_work', answers: { telework_days: ['mon', 'unlisted'] } }));
    expect(detail.lines.find((line) => line.key === 'telework_days')).toMatchObject({
      label: 'Preferred telework days',
      labelEs: 'Días de teletrabajo preferidos',
      value: ['mon', 'unlisted'],
      options: expect.arrayContaining([{ value: 'mon', label: 'Mon', labelEs: 'Lun' }]),
    });
  });

  // Ledger 1527 (#9300): a scoped form whose exact registry row is missing never
  // borrows the static steps of its key; it shows no answers, says why, and
  // cannot be approved. An unscoped form keeps the static labels (the test above).
  it('shows a scoped form as unavailable, and never approvable, when its exact template row is missing', async () => {
    backend.from.mockImplementation(() => query([]));
    const detail = await loadStewardFormReviewDetail(row({ template_key: 'alt_work', template_scope: 'org-b', answers: { telework_days: ['mon'] } }));
    expect(detail.templateUnavailable).toBe(true);
    expect(detail.lines).toEqual([]);
    expect(detail.expectation).toBeNull();
    expect(stewardFormApprovalBlock(detail)).toBe("This submitted form can't be displayed until its template is available.");
    expect(stewardFormApprovalBlock(detail, nativeUiText('es'))).toBe('Este formulario enviado no se puede mostrar hasta que su plantilla esté disponible.');
    const unscoped = await loadStewardFormReviewDetail(row({ template_key: 'alt_work', answers: { telework_days: ['mon'] } }));
    expect(unscoped.templateUnavailable).toBe(false);
    expect(unscoped.lines.find((item) => item.key === 'telework_days')?.label).toBe('Preferred telework days');
  });

  it('refuses a protected form whose answers cannot be opened and hides plaintext', async () => {
    const sealed = row({
      template_key: 'fmla_self',
      answers: { sealed: true },
    });
    expect(sealed.answers).toEqual({ sealed: true });
    backend.sensitive.mockResolvedValue({ data: null, error: { message: 'sensitive-data-unavailable' } });
    const refused = await loadStewardFormReviewDetail(sealed);
    expect(refused.answersUnavailable).toBe(true);
    expect(refused.lines).toEqual([]);
    expect(stewardFormApprovalBlock(refused)).toBe('This form\'s answers cannot be opened right now, so it cannot be approved.');
    expect(backend.sensitive).toHaveBeenCalledWith(
      expect.anything(),
      'get_sealed_forms',
      { formIds: ['f1'] },
      'https://sample.unionground.example',
    );

    const leaked = row({ template_key: 'fmla_family', answers: { condition_type: 'continuous' } });
    expect(leaked.answers).toEqual({});
    expect(leaked.answersHidden).toBe(true);
    const hidden = await loadStewardFormReviewDetail(leaked);
    expect(hidden.answersUnavailable).toBe(true);
    expect(hidden.lines).toEqual([]);
  });

  it('keeps approval unavailable when the signature is missing or an attachment is stale', async () => {
    backend.rpc.mockResolvedValueOnce({
      data: { filerSigned: false, attachments: [] },
      error: null,
    });
    const unsigned = await loadStewardFormReviewDetail(row());
    expect(stewardFormApprovalBlock(unsigned)).toBe('The worker signature is missing, so this form cannot be approved.');

    backend.rpc.mockResolvedValueOnce({
      data: { filerSigned: true, attachments: [{ id: 'file-2', filename: 'note.pdf', scanCurrent: false }] },
      error: null,
    });
    const stale = await loadStewardFormReviewDetail(row());
    expect(stewardFormApprovalBlock(stale)).toBe('These attachments need a current check before approval: note.pdf.');
    expect(stewardFormApprovalBlock(stale, nativeUiText('es'))).toBe('Se necesita una verificación actualizada de estos archivos adjuntos antes de aprobar el formulario: note.pdf.');

    // REQ-UG-FORMS-SIGNATURE-ONLY-ON-SIGNED-STATEMENTS-20261115 (#8957): a
    // template that is not a signed statement is approvable unsigned; a server
    // that does not say so is read as requiring the signature.
    backend.rpc.mockResolvedValueOnce({ data: { filerSigned: false, signatureRequired: false, attachments: [] }, error: null });
    const optional = await loadStewardFormReviewDetail(row({ template_key: 'service_request' }));
    expect(optional.signatureRequired).toBe(false);
    expect(stewardFormApprovalBlock(optional)).toBeNull();
    expect(unsigned.signatureRequired).toBe(true);

    backend.rpc.mockResolvedValueOnce({ data: null, error: { message: 'form unavailable' } });
    const unread = await loadStewardFormReviewDetail(row());
    expect(stewardFormApprovalBlock(unread)).toBe('Filing attachments are unavailable right now, so this form cannot be approved.');
    expect(unread.attachments).toEqual([]);
  });

  it('records what an ordinary review showed: its answers, confirmed files and accepted co-signers (#8728)', async () => {
    backend.rpc.mockResolvedValueOnce({
      data: {
        filerSigned: true,
        attachments: [
          { id: 'file-1', filename: 'schedule.pdf', scanCurrent: true, confirmedAt: '2026-11-01T15:00:00Z' },
          { id: 'file-2', filename: 'pending.pdf', scanCurrent: true, confirmedAt: null },
        ],
      },
      error: null,
    });
    const tables: string[] = [];
    const registry = backend.from.getMockImplementation()!;
    backend.from.mockImplementation((table: string) => {
      tables.push(table);
      if (table === 'member_form_cosigners') return query([{ id: 'cosigner-1', cosigner_user_id: 'user-n' }]);
      if (table === 'member_profiles') return query([{ id: 'user-n', full_name: 'Naomi Brooks' }]);
      return registry(table);
    });
    const shown = row();
    const detail = await loadStewardFormReviewDetail(shown);
    expect(tables).toContain('member_form_cosigners');
    expect(detail.cosigners).toEqual([{ id: 'cosigner-1', name: 'Naomi Brooks' }]);
    expect(detail.expectation).toEqual({ answers: shown.answers, attachmentIds: ['file-1'], cosignerIds: ['cosigner-1'] });
    expect(stewardFormApprovalBlock(detail)).toBeNull();
  });

  it('records a sealed review by the stored version its opened answers came from, never the answers (#8728)', async () => {
    backend.sensitive.mockResolvedValue({ data: [{ id: 'f1', answers: { condition_type: 'continuous' }, dataVersion: 'v9' }], error: null });
    const detail = await loadStewardFormReviewDetail(row({ template_key: 'fmla_self', answers: { sealed: true } }));
    expect(detail.answersUnavailable).toBe(false);
    expect(detail.expectation).toEqual({ dataVersion: 'v9', attachmentIds: ['file-1'], cosignerIds: [] });
  });

  it('keeps approval off when the co-signers cannot be read, never naming none (#8728)', async () => {
    const registry = backend.from.getMockImplementation()!;
    backend.from.mockImplementation((table: string) => (
      table === 'member_form_cosigners' ? query(null, { message: 'permission denied' }) : registry(table)
    ));
    const detail = await loadStewardFormReviewDetail(row());
    expect(detail.cosignersUnavailable).toBe(true);
    expect(detail.expectation).toBeNull();
    expect(stewardFormApprovalBlock(detail)).toBe('The co-signers could not be read right now, so this form cannot be approved.');
  });

  it('does not offer a decision until the submitted form has loaded, and refuses the filer\'s own form', () => {
    const screen = readFileSync(new URL('../features/StewardDeskSectionsScreen.tsx', import.meta.url), 'utf8');
    const review = screen.slice(screen.indexOf('function FormReview'), screen.indexOf('function BroadcastsSection'));
    const loading = review.indexOf("title={t('Loading the submitted form')}");
    const approve = review.indexOf("label={t('Approve')}");
    expect(loading).toBeGreaterThan(-1);
    expect(approve).toBeGreaterThan(loading);
    expect(review).toContain("const approvalDisabledReason = disabled ? t('Refresh to review this form again.')");
    expect(review).toContain(": busy !== null ? t('Wait for the current action to finish.') : approvalBlock ?? undefined;");
    expect(review.slice(approve, review.indexOf("label={t('Return with note')}"))).toContain('disabled={Boolean(approvalDisabledReason)} disabledReason={approvalDisabledReason}');
    expect(review).toContain('This form is yours. Another committee member reviews it.');
    expect(review.slice(0, loading)).not.toContain("label={t('Approve')}");
    const ownAt = review.indexOf('{own ?');
    const decideAt = review.indexOf("label={t('Start review')}");
    expect(ownAt).toBeGreaterThan(loading);
    expect(decideAt).toBeGreaterThan(ownAt);
    expect(review.slice(ownAt, decideAt)).toContain('This form is yours. Another committee member reviews it.');
    expect(review.slice(ownAt, decideAt)).not.toContain("label={t('Approve')}");
  });
});

// #15959: a handed-in form is read for a Steward only after the entry in the
// member's access history.
describe('the entry before a handed-in form is read', () => {
  it('is asked for first, and not for the committee member’s own form', async () => {
    backend.opening.mockImplementation(async () => {
      expect(backend.rpc).not.toHaveBeenCalled();
      expect(backend.from).not.toHaveBeenCalled();
      return { data: { ok: true, recorded: true }, error: null };
    });
    await loadStewardFormReviewDetail(row());
    expect(backend.opening).toHaveBeenCalledWith('record_member_file_opening', { p_kind: 'form', p_id: 'f1' });
    backend.opening.mockClear();
    await loadStewardFormReviewDetail(row(), true);
    expect(backend.opening).not.toHaveBeenCalled();
  });

  it('names the person who pressed Review, also when somebody else signs in while it waits', async () => {
    const own = vi.fn().mockResolvedValueOnce({ data: null, error: { code: '55P03', message: 'lock timeout' } }).mockResolvedValue({ data: { ok: true, recorded: true }, error: null });
    const writer = { ...stubSessionWriter(() => ({ rpc: own }), 'steward-a'), isCurrent: async () => false };
    await expect(loadStewardFormReviewDetail(row(), false, writer)).rejects.toThrow('The account changed');
    expect(own).toHaveBeenCalledTimes(2);
    expect(backend.opening).not.toHaveBeenCalled();
    expect(backend.from).not.toHaveBeenCalled();
  });

  it.each([['refused', { code: '42501', message: 'not authorized' }], ['unionless', { code: '55000', message: 'no union to record this opening in' }], ['unrecorded', { code: '08006', message: 'connection failure' }]])('reads nothing when it is %s', async (reason, error) => {
    backend.opening.mockResolvedValue({ data: null, error });
    await expect(loadStewardFormReviewDetail(row())).rejects.toMatchObject({ reason });
    expect(backend.rpc).not.toHaveBeenCalled();
    expect(backend.from).not.toHaveBeenCalled();
  });
});
