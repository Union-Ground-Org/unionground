// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkWarningBaseline, hasSuppressionReason, warningFingerprint } from '../apps/mobile/scripts/lint-react-hooks.mjs';

describe('mobile React hook lint', () => {
  it('runs in both mobile checks', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../apps/mobile/package.json', import.meta.url), 'utf8'));
    expect(scripts.lint).toBe('node scripts/lint-react-hooks.mjs');
    expect(scripts.check.split(' && ')).toContain('npm run lint');
    expect(scripts['check:ci'].split(' && ')).toContain('npm run lint');
  });

  it('allows old warnings to be retired and refuses replacements even when the count stays flat', () => {
    expect(checkWarningBaseline(['kept'], ['kept'], ['resolved', 'kept'])).toEqual({
      newWarnings: [], staleWarnings: [], addedToBaseline: [],
    });
    expect(checkWarningBaseline(['replacement'], ['replacement'], ['original'])).toEqual({
      newWarnings: [], staleWarnings: [], addedToBaseline: ['replacement'],
    });
    expect(checkWarningBaseline(['replacement'], ['original'])).toEqual({
      newWarnings: ['replacement'], staleWarnings: ['original'], addedToBaseline: [],
    });
  });

  it('counts repeat warnings without binding their fingerprints to line numbers', () => {
    const message = { ruleId: 'react-hooks/exhaustive-deps', message: 'Missing value', line: 4 };
    const first = warningFingerprint('src/Example.tsx', message);
    expect(warningFingerprint('src/Example.tsx', { ...message, line: 20 })).toBe(first);
    expect(warningFingerprint('src/Example.tsx', { ...message, message: 'Missing otherValue' })).not.toBe(first);
    expect(checkWarningBaseline([first, first], [first]).newWarnings).toEqual([first]);
  });

  it('requires a reason in the directive or a comment immediately above it', () => {
    const directive = '// eslint-disable-next-line react-hooks/exhaustive-deps';
    const diagnostic = { line: 3, suppressions: [{ justification: '' }] };
    expect(hasSuppressionReason(diagnostic, ['// Reload only when the member changes.', directive])).toBe(true);
    expect(hasSuppressionReason(diagnostic, ['', directive])).toBe(false);
    expect(hasSuppressionReason(diagnostic, ['// eslint-disable-next-line something', directive])).toBe(false);
    expect(hasSuppressionReason({ ...diagnostic, suppressions: [{ justification: 'One request per member.' }] }, [])).toBe(true);
  });
});
