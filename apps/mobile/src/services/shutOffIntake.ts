import type { Session } from '@supabase/supabase-js';
import { sensitiveContentRpc as webSensitiveContentRpc } from '../../../../src/lib/sensitiveContentApi.js';
import { nativeRandomUUID } from './nativeRandomUUID';
import { createCapturedSessionRpcClient, getSupabaseClient } from './supabase';

const sensitiveContentRpc = webSensitiveContentRpc as (
  client: unknown,
  operation: string,
  args: Record<string, unknown>,
  origin: string,
  accessToken?: string | null,
) => Promise<{ data: unknown; error: unknown }>;

export function newRetaliationIdempotencyKey(): string {
  return nativeRandomUUID();
}

export async function openShutOffOrLegalThreatCase(
  session: Session,
  fields: {
    title: string;
    caseType: 'Account shut off' | 'Legal threat';
    incidentDate?: string | null;
    description?: string | null;
  },
): Promise<{ caseId: string; reference: string }> {
  const client = createCapturedSessionRpcClient(session);
  const response = (await client.rpc('open_member_case', {
    p_member_id: null,
    p_title: fields.title.trim(),
    p_case_type: fields.caseType,
    p_articles: '',
    p_deadline: null,
    p_description: fields.description?.trim() || null,
    p_incident_date: fields.incidentDate?.trim() || null,
    p_remedy_sought: null,
    p_filing_status: null,
    p_assign_self: false,
  })) as { data: unknown; error: { message?: string } | null };
  if (response.error || !response.data || typeof response.data !== 'object') {
    throw new Error(response.error?.message || 'case-open-failed');
  }
  const result = response.data as Record<string, unknown>;
  const caseId = typeof result.caseId === 'string' ? result.caseId : '';
  if (!caseId) throw new Error('case-open-failed');
  return {
    caseId,
    reference: typeof result.reference === 'string' ? result.reference : '',
  };
}

export async function submitShutOffRetaliationReport(
  session: Session,
  fields: {
    caseId: string;
    incidentAt: string;
    managementPerson: string;
    protectedActivity: string;
    adverseAction: string;
    requestedSupport?: string | null;
    idempotencyKey: string;
  },
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('retaliation-report-unavailable');
  const { privateFileApiOrigin } = await import('./privateFileAccess');
  const origin = privateFileApiOrigin();
  const result = await sensitiveContentRpc(
    supabase,
    'casework_submit_retaliation_report',
    {
      p_case_id: fields.caseId,
      p_incident_at: fields.incidentAt,
      p_management_person: fields.managementPerson,
      p_protected_activity: fields.protectedActivity,
      p_adverse_action: fields.adverseAction,
      p_requested_support: fields.requestedSupport || null,
      p_idempotency_key: fields.idempotencyKey,
    },
    origin,
    session.access_token,
  );
  if (result.error) {
    throw new Error((result.error as { message?: string }).message || 'retaliation-report-failed');
  }
}
