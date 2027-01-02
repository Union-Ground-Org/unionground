// Shape-only synthetic member summary fixture. Never a legal record.
export const filingSource = {
  provenance_id: 'prov-' + 'a'.repeat(64), content_sha256: '1'.repeat(64),
  source: { publisher: 'Test publisher', url: 'https://example.org/source' },
  capture: { method: 'http-get' }, review: { status: 'unreviewed' },
  retrieved_at: '2026-01-01T12:00:00Z', as_of: '2026-01-01',
};
