import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { groupReferralCode, normalizeReferralSummary, recruitedYtdFrom, REFERRAL_COPY } from './memberReferral';
import { referralCopyFor } from './memberReferral';
import { duesStrings as duesStringsEs } from '../../../../src/lib/i18n/locales/es/dues.js';
import { duesStrings } from '../../../../src/lib/i18n/locales/en/dues.js';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

// REQ-UG-NATIVE-MEMBER-REFERRAL-CODE-20261111 (#8175).
describe('native worker referral code', () => {
  it('keeps only a well-formed code and a non-negative recruited count', () => {
    expect(normalizeReferralSummary({ code: '0A1B2C3D4E5F', recruitedYtd: 2 })).toEqual({ code: '0A1B2C3D4E5F', recruitedYtd: 2 });
    expect(normalizeReferralSummary({ code: '0a1b2c3d4e5f', recruitedYtd: 0 })).toEqual({ code: null, recruitedYtd: 0 });
    expect(normalizeReferralSummary({ code: '0A1B2C3D4E5F', recruitedYtd: -1 })).toEqual({ code: '0A1B2C3D4E5F', recruitedYtd: null });
    // Nothing shows when the server returns no code and no count.
    for (const value of [null, undefined, [], 'code', { code: null }, { code: 'short', recruitedYtd: 1.5 }]) {
      expect(normalizeReferralSummary(value)).toBeNull();
    }
  });

  it('groups the code as the web does', () => {
    expect(groupReferralCode('0A1B2C3D4E5F')).toBe('0A1B-2C3D-4E5F');
  });

  it('takes the Home count only from a rewards summary that returned it', () => {
    expect(recruitedYtdFrom({ totalPoints: 40, recruitedYtd: 3 })).toBe(3);
    expect(recruitedYtdFrom({ totalPoints: 40, recruitedYtd: 0 })).toBe(0);
    for (const value of [null, {}, { recruitedYtd: null }, { recruitedYtd: '3' }, { recruitedYtd: -2 }, [3]]) {
      expect(recruitedYtdFrom(value)).toBeNull();
    }
  });

  it('matches the web English and Spanish labels', () => {
    expect(REFERRAL_COPY.title).toBe(duesStrings['rewards.referralTitle']);
    expect(REFERRAL_COPY.codeLabel('0A1B-2C3D-4E5F')).toBe(duesStrings['rewards.referralCodeAria'].replace('{code}', '0A1B-2C3D-4E5F'));
    expect(REFERRAL_COPY.count(4)).toBe(duesStrings['rewards.referralCount'].replace('{count}', '4'));

    const es = referralCopyFor('es');
    expect(es.title).toBe(duesStringsEs['rewards.referralTitle']);
    expect(es.codeLabel('0A1B-2C3D-4E5F')).toBe(duesStringsEs['rewards.referralCodeAria'].replace('{code}', '0A1B-2C3D-4E5F'));
    expect(es.count(4)).toBe(duesStringsEs['rewards.referralCount'].replace('{count}', '4'));
    expect(es.share).toBe('Compartir código');
    expect(es.shareMessage('0A1B-2C3D-4E5F')).toContain('0A1B-2C3D-4E5F');
    expect(es.shareMessage('0A1B-2C3D-4E5F')).not.toMatch(/\busted(es)?\b/iu);
  });

  it('keeps the referral labels in this edition\'s words', () => {
    expect(REFERRAL_COPY.title).toBe('Your referral code');
    expect(REFERRAL_COPY.codeLabel('0A1B-2C3D-4E5F')).toBe('Referral code 0A1B-2C3D-4E5F');
    expect(REFERRAL_COPY.count(4)).toBe('Workers recruited this year: 4');
  });

  it('shows the recruited count on live Home only when the summary returned it', () => {
    const home = read('../../app/(tabs)/home.tsx');
    expect(home).toContain('const recruitedYtd = useMemberRecruitedCount(deskRole === null);');
    expect(home).toMatch(/\{recruitedYtd !== null \? \(\s*<Metric value=\{recruitedYtd\} label=\{t\(REFERRAL_COPY\.homeLabel\)\}/);
    expect(home).toContain("hint={t('Opens Contributions.')} width={lastMemberRowWidth} onPress={() => router.push('/feature/rewards' as never)}");
    const hook = read('../features/home/useMemberRecruitedCount.ts');
    expect(hook).toContain("rpc('get_member_rewards_summary')");
    expect(hook).toContain('reply.error ? null : recruitedYtdFrom(reply.data)');
    expect(hook).toContain("mode === 'authenticated'");
  });

});
