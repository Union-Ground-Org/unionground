import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { LEGAL_DOCUMENTS, LEGAL_PAGE_KEYS, LEGAL_SITE_ORIGIN, legalDocument, legalPlainText, legalSiteUrl } from './legalDocuments';

describe('in-app legal documents', () => {

  it('covers every public legal page from the site', () => {
    expect(LEGAL_PAGE_KEYS).toEqual(['privacy', 'terms', 'accessibility', 'accessibility-statement', 'about', 'ai-disclosure', 'retention']);
    expect(legalDocument('terms')?.title).toBe('Terms of use');
    expect(legalDocument('missing')).toBeNull();
  });

  // Owner Q13 decision of 2026-09-12 (contract:
  // docs/superpowers/specs/2026-09-15-inhouse-ai-mesh-contract.md).
  // The in-app documents must
  // carry the same in-house mesh wording as the web strings and none of the
  // retired Gateway/Gemini claims.
  // #3703: platform mesh first, centrally managed
  // Fireworks failover, organization-level aggregate. Mirrors the web legal tests.
  // The failover was retired on December 8, 2026 (#13240). The second form in
  // each pair is the pending wording the next legal release writes here.
  describe('mesh-first platform AI, central failover and organization-level aggregate', () => {
    const disclosure = LEGAL_DOCUMENTS['ai-disclosure'];
    const privacy = LEGAL_DOCUMENTS.privacy;
    const retention = LEGAL_DOCUMENTS.retention;
    const section = (document: typeof disclosure, heading: string) => document.sections.find((entry) => entry.heading === heading);

    it('carries no retired vendor claim on any in-app document', () => {
      const blob = Object.values(LEGAL_DOCUMENTS).map((document) => legalPlainText(document)).join('\n');
      expect(blob).not.toMatch(/gemini-3-flash/i);
      expect(blob).not.toMatch(/Vercel AI Gateway/i);
      expect(blob).not.toMatch(/cannot substitute another gateway or model/);
      expect(blob).not.toMatch(/Gateway compliance metadata/);
    });
  });
});
import { catalogue } from '../../../../src/lib/i18n/allLanguages.js';

// Union Ground has no published website, legal entity statement, or
// support mailbox yet. The in-app reader must therefore describe this build
// honestly and must never borrow a sibling product's identity or addresses.
// When Union Ground publishes its own instruments, pin the reader to them
// here the way Union Ground pins its reader to its web catalogue.

const allText = (key: (typeof LEGAL_PAGE_KEYS)[number]) => legalPlainText(LEGAL_DOCUMENTS[key]);

// The sibling product's names and account identifiers are listed only as
// digests (config/sample-backend.json, scripts/lib/denied-identity.mjs).
const deniedTokenDigests = new Set((JSON.parse(
  readFileSync(new URL('../../../../config/sample-backend.json', import.meta.url), 'utf8'),
) as { forbiddenIdentityTokenSha256: string[] }).forbiddenIdentityTokenSha256);
const deniedIdentityTokensIn = (text: string) => (text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [])
  .flatMap((token) => [token, ...token.split('-')])
  .filter((token) => deniedTokenDigests.has(createHash('sha256').update(`union-ground/deny-list/v1:${token}`).digest('hex')));
function englishMessages(): Record<string, string> {
  // Read the actual published table: Spanish is a lazy chunk on the web,
  // so its source position can no longer delimit the English literal.
  return catalogue.en;
}
const mappedKeys: readonly string[] = [
  'legal.privacy.title',
  'legal.privacy.intro',
  'legal.privacy.hold.title',
  'legal.privacy.hold.body',
  'legal.privacy.use.title',
  'legal.privacy.use.body',
  'legal.privacy.control.title',
  'legal.privacy.control.body',
  'legal.privacy.mobile.title',
  'legal.privacy.mobile.body',
  'legal.privacy.ai.title',
  'legal.privacy.ai.body',
  'legal.privacy.sharing.title',
  'legal.privacy.sharing.body',
  'legal.terms.title',
  'legal.terms.intro',
  'legal.terms.eligibility.title',
  'legal.terms.eligibility.body',
  'legal.terms.fees.title',
  'legal.terms.fees.body',
  'legal.terms.responsibility.title',
  'legal.terms.responsibility.body',
  'legal.terms.records.title',
  'legal.terms.records.body',
  'legal.terms.availability.title',
  'legal.terms.availability.body',
  'legal.terms.support.title',
  'legal.terms.support.body',
  'legal.terms.automated.title',
  'legal.terms.automated.body',
  'legal.terms.aiProviders.title',
  'legal.terms.aiProviders.body',
  'legal.accessibility.title',
  'legal.accessibility.intro',
  'legal.accessibility.standards.title',
  'legal.accessibility.standards.body',
  'legal.accessibility.supported.title',
  'legal.accessibility.supported.body',
  'legal.accessibility.report.title',
  'legal.accessibility.report.body',
  'legal.accessibility.alternative.title',
  'legal.accessibility.alternative.body',
  'about.title',
  'about.intro',
  'about.product.title',
  'about.product.body',
  'about.serves.title',
  'about.serves.body',
  'about.company.title',
  'about.company.body',
  'about.independence.title',
  'about.independence.body',
  'about.contact.title',
  'legal.aiDisclosure.title',
  'legal.aiDisclosure.intro',
  'legal.aiDisclosure.route.title',
  'legal.aiDisclosure.route.body',
  'legal.aiDisclosure.sent.title',
  'legal.aiDisclosure.sent.body',
  'legal.aiDisclosure.controls.title',
  'legal.aiDisclosure.controls.body',
  'legal.aiDisclosure.connector.title',
  'legal.aiDisclosure.connector.body',
  'legal.aiDisclosure.chapter.title',
  'legal.aiDisclosure.chapter.body',
  'legal.aiDisclosure.sensitive.title',
  'legal.aiDisclosure.sensitive.body',
  'legal.retention.title',
  'legal.retention.intro',
  'legal.retention.live.title',
  'legal.retention.live.body',
  'legal.retention.chapter.title',
  'legal.retention.chapter.body',
  'legal.retention.tasks.title',
  'legal.retention.tasks.body',
  'legal.retention.compass.title',
  'legal.retention.compass.body',
  'legal.retention.aiAggregate.title',
  'legal.retention.aiAggregate.body',
  'legal.retention.ballot.title',
  'legal.retention.ballot.body',
  'legal.retention.interest.title',
  'legal.retention.interest.body',
  'legal.retention.rsvp.title',
  'legal.retention.rsvp.body',
  'legal.retention.audit.title',
  'legal.retention.audit.body',
  'legal.retention.backups.title',
  'legal.retention.backups.body',
  // REQ-UNIONGROUND-FORMAL-ACCESSIBILITY-STATEMENT-20261010: the formal
  // statement ships on the phone as a verbatim mirror of the web English copy.
  'legal.accessibilityStatement.title',
  'legal.accessibilityStatement.intro',
  'legal.accessibilityStatement.notice',
  'legal.accessibilityStatement.status.title',
  'legal.accessibilityStatement.status.body',
  'legal.accessibilityStatement.scope.title',
  'legal.accessibilityStatement.scope.body',
  'legal.accessibilityStatement.evaluation.title',
  'legal.accessibilityStatement.evaluation.body',
  'legal.accessibilityStatement.exceptions.title',
  'legal.accessibilityStatement.exceptions.body',
  'legal.accessibilityStatement.unexercised.title',
  'legal.accessibilityStatement.unexercised.body',
  'legal.accessibilityStatement.feedback.title',
  'legal.accessibilityStatement.feedback.body',
  'legal.accessibilityStatement.alternative.title',
  'legal.accessibilityStatement.alternative.body',
  'legal.summaryNotice',
  'legal.termsNotice',
];


describe('native legal reader', () => {
  it('keeps every legal route the app links to', () => {
    expect(LEGAL_PAGE_KEYS).toEqual(['privacy', 'terms', 'accessibility', 'accessibility-statement', 'about', 'ai-disclosure', 'retention']);
    for (const key of LEGAL_PAGE_KEYS) {
      expect(legalDocument(key)?.key).toBe(key);
      expect(LEGAL_DOCUMENTS[key].sections.length).toBeGreaterThan(0);
    }
    expect(legalDocument('dues')).toBeNull();
  });

  it('names no sibling product, company, site, or mailbox', () => {
    for (const key of LEGAL_PAGE_KEYS) {
      const text = allText(key);
      expect(text, key).not.toMatch(/unionground\.net|sibling|@/i);
      expect(deniedIdentityTokensIn(text), key).toEqual([]);
      expect(LEGAL_DOCUMENTS[key].contactEmail, key).toBe('');
      expect(LEGAL_DOCUMENTS[key].instrument ?? null, key).toBeNull();
      expect(text.startsWith('Union Ground · '), key).toBe(true);
    }
  });

  it('opens no website until Union Ground publishes one', () => {
    expect(LEGAL_SITE_ORIGIN).toBeNull();
    for (const key of LEGAL_PAGE_KEYS) expect(legalSiteUrl(LEGAL_DOCUMENTS[key])).toBeNull();
  });

  it('states what the preview does and does not do', () => {
    const privacy = allText('privacy');
    expect(privacy).toContain('fictional people and records');
    expect(privacy).toContain('Nothing you enter is sent to a Union Ground server.');
    expect(privacy).toContain('does not register for remote push notifications');
    expect(allText('ai-disclosure')).toContain('not live AI');
    expect(allText('terms')).toContain('A card majority shown in the app is not certification or recognition.');
    for (const key of LEGAL_PAGE_KEYS) {
      expect(LEGAL_DOCUMENTS[key].notice, key).toContain('formal policies are not published yet');
    }
  });

  // The About page states that
  // Union Ground stands alone instead of naming another product.
  it('describes Union Ground as a separate product without naming another one', () => {
    const about = LEGAL_DOCUMENTS.about.sections.find((section) => section.heading === 'A separate product');
    expect(about?.body).toBe('Union Ground is built for workers forming a union. It shares no members, data, hosting or sign-in with any other product.');
    expect(LEGAL_DOCUMENTS.about.sections.map((section) => section.heading)).not.toContain('A sibling of Union Ground');
    expect(LEGAL_DOCUMENTS.about.notice).toContain('Content last reviewed: 2026-10-15.');
  });

  it('keeps existing-union concepts out of the reader', () => {
    for (const key of LEGAL_PAGE_KEYS) {
      expect(allText(key), key).not.toMatch(/\b(steward|grievance|chapter|dues|Weingarten)\b/i);
    }
  });
});
