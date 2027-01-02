// #12808 (android-member-122, ios-admin-277, ios-vp-308) and standards 2.8:
// a form's status pill carries its meaning. Returned to you needs the
// reader's action (due); Approved is done (ok); Submitted and In review are
// with the steward (info); a draft is not yet sent (neutral).
const FORM_STATUS_TONES: Record<string, 'ok' | 'due' | 'info' | 'neutral'> = { returned: 'due', approved: 'ok', submitted: 'info', in_review: 'info', draft: 'neutral' };

export function formStatusTone(status: string): 'ok' | 'due' | 'info' | 'neutral' {
  return FORM_STATUS_TONES[status] ?? 'neutral';
}

/** Forms returned for the reader's action first; the rest keep their order. */
export function returnedFormsFirst<T extends { status: string }>(forms: readonly T[]): T[] {
  return [...forms.filter((form) => form.status === 'returned'), ...forms.filter((form) => form.status !== 'returned')];
}
