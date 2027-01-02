export type GroupStepKind = 'grievance' | 'campaign';
export type EscalationWord = 'help' | 'helpLabel' | 'helpBody' | 'together' | 'togetherIntro' | 'togetherAbout' | 'kind' | GroupStepKind
  | 'propose' | 'close' | 'grievanceBody' | 'campaignBody';
export declare const GROUP_STEP_KINDS: readonly GroupStepKind[];
export declare const STEWARD_ESCALATION_WORDS: Readonly<Record<'en' | 'es', Readonly<Record<EscalationWord, string>>>>;
export function escalationWord(lang: string, key: EscalationWord, values?: Readonly<Record<string, string>>): string;
export function groupProposalBody(lang: string, kind: GroupStepKind, topic: string): string;
