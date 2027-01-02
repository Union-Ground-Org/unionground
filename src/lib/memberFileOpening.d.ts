export type MemberFileKind = 'case_file' | 'form_file' | 'pay_proof_file' | 'form';
export class MemberFileOpeningError extends Error {
  constructor(reason: 'refused' | 'unionless' | 'unrecorded', cause?: unknown);
  readonly reason: 'refused' | 'unionless' | 'unrecorded';
}
/** Resolves once the opening is recorded or needs no entry; otherwise throws and nothing may be shown. */
export function recordMemberFileOpening(
  client: { rpc: (name: 'record_member_file_opening', args: { p_kind: MemberFileKind; p_id: string }) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> },
  kind: MemberFileKind,
  id: string,
): Promise<void>;
/** The same for a form that may be the reader's own: then nothing is asked. */
export function recordFormOpening(client: unknown, formId: string, readerId: string): Promise<void>;
