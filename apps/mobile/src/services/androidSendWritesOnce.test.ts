import { existsSync, globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const { sendWritesOnce, INTERCEPTOR, OTHER_READS } = createRequire(import.meta.url)('../../plugins/with-android-send-writes-once.js') as {
  sendWritesOnce: (source: string) => string;
  INTERCEPTOR: string;
  OTHER_READS: string[];
};
// Named in OTHER_READS although it keeps something, and the only table it may write.
// #15725: a chart of meeting check-ins remembers which people it was counted from. The
// same call again finds them there, writes nothing and gives the same answer, as
// get_pulse_meeting_turnout does. Taking the name out would only stop Android from
// loading the chart again after a cut connection.
const REMEMBERS: Record<string, string[]> = { preview_pulse_chart: ['private.pulse_release_partitions'] };
const mobile = new URL('../../', import.meta.url);
// The names after /rest/v1/rpc/ that Android sends again, as the app matches them.
const path = /Regex\("\/rest\/v1\/rpc\/([^"]+)"\)/.exec(INTERCEPTOR)?.[1] ?? '';
const sentAgain = (name: string) => new RegExp(`^(?:${path})$`).test(name);
const generated = `package org.unionground.app

import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher

class MainApplication : Application(), ReactApplication {
  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }
}
`;

// Only what prebuild writes. That a cut connection leaves one case on the
// server is the emulator proof on the pull request.
describe('Android sends a write once (#15761)', () => {
  it('gives every client of the app the interceptor before React Native starts, once', () => {
    const once = sendWritesOnce(generated);
    expect(sendWritesOnce(once)).toBe(once);
    const wiring = once.indexOf('OkHttpClientProvider.setOkHttpClientFactory {');
    expect(wiring).toBeGreaterThan(once.indexOf('super.onCreate()'));
    expect(wiring).toBeLessThan(once.indexOf('loadReactNative(this)'));
    expect(once.match(/\.addInterceptor\(SendWritesOnce\)/g)).toHaveLength(1);
    expect(once.match(/override fun isOneShot\(\) = true/g)).toHaveLength(1);
    expect(once).toContain('import com.facebook.react.modules.network.OkHttpClientProvider\n');
    // This would also stop a second address from being tried.
    expect(once).not.toContain('retryOnConnectionFailure');
  });

  it('stops the build when the generated file no longer has the place for it', () => {
    expect(() => sendWritesOnce(generated.replace('    super.onCreate()\n', ''))).toThrow('MainApplication.kt changed');
    expect(() => sendWritesOnce(sendWritesOnce(generated).replace('isOneShot() = true', 'isOneShot() = false'))).toThrow('MainApplication.kt changed');
  });

  it('is registered with the app', () => {
    expect(readFileSync(new URL('app.config.ts', mobile), 'utf8')).toContain("'./plugins/with-android-send-writes-once.js'");
  });

  describe('sends a function again by its name', () => {
    const sources = globSync('{src,app}/**/*.{ts,tsx}', { cwd: mobile }).filter((file) => !file.includes('.test.')).map((file) => new URL(file, mobile));
    const texts = new Map<string, string>();
    // With the website's own files that the phone uses, such as the civic calls.
    for (const file of sources) {
      if (texts.has(file.href) || !existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      texts.set(file.href, text);
      for (const [, from] of text.matchAll(/['"](\.{1,2}\/[^'"]+\.js)['"]/g)) sources.push(new URL(from ?? '', file));
    }
    // The newest definition of every function, so a write in a helper counts too.
    const bodies = new Map<string, string>();
    const definition = /create\s+(?:or\s+replace\s+)?function\s+((?:public|private)\.\w+)\s*\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi;
    const migrations = new URL('../../supabase/migrations/', mobile);
    for (const file of globSync('*.sql', { cwd: migrations }).sort()) {
      for (const [, name, , body] of readFileSync(new URL(file, migrations), 'utf8').matchAll(definition)) {
        if (name) bodies.set(name.toLowerCase(), (body ?? '').replace(/--.*$/gm, ''));
      }
    }
    // Every function of the database that the phone names.
    const called = new Set([...texts.values()].flatMap((text) => [...text.matchAll(/['"]([a-z][a-z0-9_]+)['"]/g)].map((match) => match[1] ?? ''))
      .filter((name) => bodies.has(`public.${name}`)));
    const written = (name: string, seen: Set<string>): string[] => {
      const body = bodies.get(name);
      if (body === undefined || seen.has(name)) return [];
      seen.add(name);
      const own = [...body.matchAll(/\b(?:insert\s+into|delete\s+from|update(?=\s+[\w.]+\s+(?:as\s+)?(?:\w+\s+)?set\b))\s+([\w.]+)/gi)].map((match) => match[1] ?? '');
      return [...own, ...[...body.matchAll(/\b((?:public|private)\.\w+)\s*\(/gi)].flatMap((match) => written((match[1] ?? '').toLowerCase(), seen))];
    };
    // Only reads: nothing in it, or in what it calls, writes, runs a composed
    // statement, or is a function whose text is not here (a renamed one, or an
    // older form of the same name).
    const onlyReads = (name: string, remembers: string[] = []) => {
      const seen = new Set<string>();
      if (written(`public.${name}`, seen).some((table) => !remembers.includes(table))) return false;
      return [...seen].every((one) => {
        const body = bodies.get(one) ?? '';
        return !/\b(?:merge\s+into|truncate|execute|nextval|pg_notify|net\.http_\w+)\b/i.test(body)
          && [...body.matchAll(/\b((?:public|private)\.\w+)\s*\(/gi)].every((match) => match[1]?.toLowerCase() !== one
            // "insert into a_table(" looks like a call: a table named in REMEMBERS is none.
            && (bodies.has((match[1] ?? '').toLowerCase()) || remembers.includes((match[1] ?? '').toLowerCase())));
      });
    };

    it('only when a second call saves nothing twice that a person entered', () => {
      const names = [...called].filter(sentAgain);
      expect(names.length).toBeGreaterThan(150);
      const writes = new Set(names.flatMap((name) => written(`public.${name}`, new Set())));
      // A figure, a period, a stored Pulse answer with its chapter's key (#13551)
      // or a guide kept as it stands, a request marked expired:
      // a second call changes nothing more. The audit line says who opened the
      // analytics, once per call. A new table here has to bear being written
      // twice; if it cannot, name the function as a write.
      expect([...writes].sort()).toEqual([
        'private.admin_approval_request_events',
        'private.admin_approval_requests',
        'private.organization_start_guide_state',
        'private.pulse_activity_weeks',
        'private.pulse_answer_keys',
        'private.pulse_answers',
        'private.pulse_casework_frozen_weeks',
        'private.pulse_member_action_months',
        'private.pulse_release_partitions',
        'private.workload_report_periods',
        'public.organization_audit_events',
      ]);
    });

    it('for every read the phone calls, whatever its name (#15917)', () => {
      // A name here is a new read: add it in full to OTHER_READS.
      expect([...called].filter((name) => onlyReads(name) && !sentAgain(name))).toEqual([]);
      // A name here writes by now, or the phone no longer calls it: take it out.
      expect(OTHER_READS.filter((name) => !called.has(name) || !onlyReads(name, REMEMBERS[name]) || !sentAgain(name))).toEqual([]);
      // A name here only reads again, or left OTHER_READS: take it out of REMEMBERS.
      expect(Object.keys(REMEMBERS).filter((name) => onlyReads(name) || !OTHER_READS.includes(name))).toEqual([]);
    });

    it.each([
      // Named like a read, and each one writes.
      'member_pay_offer_ranges', 'evidence_log_filing_windows', 'steward_action_plans',
      'export_my_evidence_pack', 'download_admin_approval_export', 'heartbeat_member_presence',
      // What the previews lead to.
      'apply_bulk_role_changes', 'offboard_member', 'save_pulse_chart', 'respond_to_cosign',
    ])('but not %s', (name) => {
      expect(called.has(name) && !onlyReads(name)).toBe(true);
      expect(sentAgain(name)).toBe(false);
    });

    it.each(['preview_pulse_chart_and_share', 'preview_case_and_open', 'civic_my_orgs_join', 'pulse_chart_options_save', 'save_preview_pulse_chart'])('and not an invented write that only sounds like one: %s', (name) => {
      expect(sentAgain(name)).toBe(false);
    });
  });
});
