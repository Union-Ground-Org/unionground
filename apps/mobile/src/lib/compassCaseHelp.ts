// "Ask the Guide about this issue", the phone half of the website's case help.
// The keys must equal CASE_HELP_QUESTIONS in api/_lib/compassPrompts.js; only a
// key and the issue id leave the phone. The server enforces both switches and
// re-reads the issue.
import { isFeatureEnabled, type OrganizationSwitchConfiguration } from './featureSwitches';

export type CaseHelpQuestionKey = 'next' | 'prepare' | 'rights';

export const CASE_HELP_QUESTIONS: ReadonlyArray<{ key: CaseHelpQuestionKey; label: string }> = Object.freeze([
  { key: 'next', label: 'What happens next?' },
  { key: 'prepare', label: 'What should I prepare?' },
  { key: 'rights', label: 'Which organizing rights may apply?' },
]);

export function caseHelpEnabled(configuration: OrganizationSwitchConfiguration): boolean {
  return Boolean(configuration)
    && isFeatureEnabled(configuration, 'features.ai_assistant.enabled', true)
    && isFeatureEnabled(configuration, 'features.ai_assistant.case_help', false);
}

export function caseHelpIncludesNarrative(configuration: OrganizationSwitchConfiguration): boolean {
  return isFeatureEnabled(configuration, 'features.ai_assistant.case_context_includes_narrative', false);
}

export function caseHelpRefusalMessage(code: unknown): string {
  if (code === 'feature_disabled') return 'Your organization has turned off Guide issue help.';
  if (code === 'case_unavailable') return 'The Guide can’t open this issue right now.';
  if (code === 'compass_paused') return 'The Guide is paused by your organization’s Admin or by Union Ground.';
  if (code === 'role_rate_limit' || code === 'shared_rate_limit') return 'The Guide is at its hourly limit. Try again later.';
  return 'The Guide couldn’t answer right now. Try again shortly.';
}
