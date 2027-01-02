import type { DecisionGuide } from "./decisionGuide.js";
export type NoticeAudience = {
  value: string;
  kind: 'chapter' | 'organization' | 'unit' | 'committee' | 'group';
  chapterId: string;
  name: string;
  unitId?: string;
  committeeId?: string;
  groupId?: string;
  parentId?: string | null;
  groupChapterId?: string | null;
  groupKind?: string | null;
};
export type NoticeAudienceContext = {
  chapterId: string | null | undefined;
  role: string | null | undefined;
  canPostOrganization?: boolean;
  includeGroups?: boolean;
  nameReadings?: ((visibleName: string) => string[]) & { positions?: (visibleName: string) => string[][] };
  isCurrent?: () => boolean;
};
type NoticeClient = {
  rpc: (name: string, fields?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
export declare const NOTICE_AUDIENCE_UNAVAILABLE: 'notice_audience_unavailable';
export declare function sameAudienceChoice(fresh: NoticeAudience, chosen: NoticeAudience): boolean;
export declare function loadNoticeAudiences(client: NoticeClient, context: NoticeAudienceContext): Promise<NoticeAudience[] & { ambiguousGroups?: number; ambiguousGroupNames?: string[]; postingAccess?: false }>;
export declare function publishNoticeAudience(client: NoticeClient, title: string, body: string, locale: string, audience?: NoticeAudience, operationKey?: string, decisionGuide?: DecisionGuide | null, draftId?: string | null): Promise<unknown>;
export declare function publishNoticeForAudience(client: NoticeClient, title: string, body: string, locale: string, value: string | NoticeAudience | undefined, context: NoticeAudienceContext, operationKey?: string, decisionGuide?: DecisionGuide | null, draftId?: string | null): Promise<unknown>;
