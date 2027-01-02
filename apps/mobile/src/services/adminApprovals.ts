import { withReadDeadline } from '../lib/readDeadline';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

export type AdminGrant = { targetUserId: string } & (
  | { kind: 'grant_chapter_admin'; chapterId: string }
  | { kind: 'grant_organization_admin'; chapterId?: null }
);

export type Approval = {
  id: string;
  kind: AdminGrant['kind'] | 'invite_admin' | 'reset_admin_mfa' | 'full_export';
  status: 'pending' | 'approved' | 'used' | 'refused' | 'cancelled' | 'expired';
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  targetUserId: string | null;
  chapterId: string | null;
  inviteEmail: string | null;
  inviteName: string | null;
  unitId: string | null;
  locale: 'en' | 'es' | null;
  exportKind: 'filtered' | 'member_directory_csv' | 'coordination_schedule' | null;
  domains: ('members' | 'cases' | 'tasks' | 'minutes' | 'timeline' | 'contacts')[] | null;
  format: 'json' | 'csv' | 'xlsx' | null;
  from: string | null;
  to: string | null;
  downloadExpiresAt: string | null;
};

export type ListedApproval = Approval & {
  requestedByName: string | null;
  targetName: string | null;
  approvers: { name: string | null }[];
  decisionHint: string | null;
  canDecide: boolean;
  canCancel: boolean;
};
export type ApprovalList = { enabled: boolean; admins: number; requests: ListedApproval[] };

export async function listAdminApprovals(writer: MobileSessionWriter): Promise<ApprovalList> {
  const data = await withReadDeadline(businessRpc(writer, 'list_admin_approval_requests')) as ApprovalList;
  if (typeof data?.enabled !== 'boolean' || !Array.isArray(data.requests)) throw new Error('Missing approval list');
  return data;
}

// A bulk caller supplies one key per intended grant and retains it on retry.
// A duplicate may belong to a different requester. Only the list names approvers.
export async function requestAdminApproval(writer: MobileSessionWriter, grant: AdminGrant, requestKey: string) {
  const data = await businessRpc(writer, 'request_admin_approval', {
    p_kind: grant.kind, p_target_user: grant.targetUserId, p_chapter_id: grant.chapterId ?? null,
    p_details: {}, p_request_key: requestKey,
  }) as { required: false } | { required: true; request: Approval };
  if (data?.required === false) return data;
  const row = data?.request;
  if (!data?.required || !row?.id || row.kind !== grant.kind || row.targetUserId !== grant.targetUserId
    || row.chapterId !== (grant.chapterId ?? null)) throw new Error('Unexpected approval request');
  return data;
}

export type Decision = 'approve' | 'refuse' | 'cancel' | 'finish';
export type Receipt = Approval['status'] | 'invited' | 'auditGap' | 'unnotified' | 'removed' | 'none';

export async function decideAdminApproval(
  writer: MobileSessionWriter, row: ListedApproval, action: Decision, current: () => boolean,
): Promise<Receipt> {
  const args = { p_request_id: row.id };
  const result = action === 'finish' ? row : ((action === 'cancel'
    ? await businessRpc(writer, 'cancel_admin_approval', args)
    : await businessRpc(writer, 'decide_admin_approval', { ...args, p_approve: action === 'approve' })
  ) as { request: Approval }).request;
  if (result.id !== row.id || result.kind !== row.kind || !result.status) throw new Error('Unexpected decision');
  if ((action !== 'approve' && action !== 'finish') || result.status !== 'approved'
    || result.decidedBy !== writer.userId || result.requestedBy === writer.userId) return result.status;

  // The server executes grants and exports. These two actions must instead
  // finish under the deciding Admin's authority, using the recorded fields.
  const invite = result.kind === 'invite_admin';
  if (!invite && result.kind !== 'reset_admin_mfa') return result.status;
  const body = invite ? {
    action: 'create', initialRole: 'admin', email: result.inviteEmail, fullName: result.inviteName,
    chapterId: result.chapterId, locale: result.locale, ...(result.unitId ? { unitId: result.unitId } : {}),
  } : { userId: result.targetUserId };
  const { resolvePortalApiOrigin } = await import('../lib/portalApiOrigin');
  const session = await writer.session();
  if (!current() || session.user.id !== result.decidedBy) throw new Error('Admin changed');
  const path = invite ? '/api/admin-invitations' : '/api/admin-mfa-reset';
  // Bound both the POST and the response body. A timeout leaves the outcome
  // unknown, so the card refreshes the list without replaying the action.
  const controller = new AbortController();
  async function finish() {
    const response = await fetch(resolvePortalApiOrigin() + path, {
      method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const reply = await response.json() as {
      error?: string; accepted?: boolean; removed?: number; total?: number; notified?: boolean; audited?: boolean;
    };
    if (!response.ok) throw Object.assign(new Error('Approval completion failed'), {
      code: reply.error, removed: reply.removed, total: reply.total,
    });
    return reply;
  }
  const reply = await withReadDeadline(finish()).finally(() => controller.abort());
  if (invite && reply.accepted === true) return 'invited';
  if (invite || typeof reply.removed !== 'number') throw new Error('Missing completion receipt');
  return reply.audited === false ? 'auditGap' : reply.notified !== true ? 'unnotified' : reply.removed ? 'removed' : 'none';
}
