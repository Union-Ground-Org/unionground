// #16388: one place that hears every "practice only" answer of the shared demo.
//
// Every visitor of the public demo, a store reviewer included, signs in as one
// of the same few SAMPLE people, so the database keeps nothing of what they
// type: it refuses with SQLSTATE 42501 and the hint shared-demo-practice-only.
// Many screens would show that as a plain failure. This hears it beside the
// screen, for a function, a table and a file, and the app then says that it was
// practice. The answer itself reaches its screen unchanged.
//
// The writes below are answered here and never leave the phone, so the words
// somebody typed stay in their form, whatever the server would say.
//
// The person is read from the token the request carried, never from the answer
// alone, so nobody else can ever be told that something was practice.
import { emailFromAccessToken, sessionIDFromAccessToken } from '../../../../src/lib/exactSessionStorage.js';
import { isSamplePersonaEmail } from '../../../../src/lib/sampleBackend';

const HINT = 'shared-demo-practice-only';
const ANSWERED_HERE: ReadonlySet<string> = new Set([
  'add_chapter_health_coaching', 'add_chapter_task_comment', 'begin_member_case_file_upload', 'casework_add_bargaining_event', 'casework_add_bargaining_proposal',
  'casework_create_bargaining_workspace', 'casework_create_checklist_template', 'create_chapter_task', 'create_chapter_task_from_message', 'create_member_event_model',
  'create_organization_group', 'publish_vote_campaign', 'request_admin_approval', 'request_chapter_connection_handshake', 'request_chapter_handshake',
  'resolve_member_emergency_alert_attempt', 'resolve_member_emergency_checklist', 'respond_contextual_pulse',
  'save_case_settlement', 'save_chapter_connection_profile', 'save_chapter_contact_log', 'save_chapter_unit_settings',
  'save_configured_workload_log', 'save_digital_action', 'save_learning_content', 'save_organization_chart_node', 'save_organization_survey_session',
  'save_organization_timeline_event', 'save_organization_topic_progress', 'save_pulse_chart', 'save_pulse_chart_note', 'save_unit_settings',
  'save_unit_workload_log', 'save_vote_campaign_draft', 'send_conversation_named_item', 'set_channel_keyword_alerts', 'set_organization_setting',
  'submit_organization_survey_session', 'transition_member_mentorship_pair', 'update_chapter_task_content', 'update_chapter_task_fields',
].map((name) => `/rest/v1/rpc/${name}`).concat('/rest/v1/chapter_threads', '/rest/v1/chapter_thread_posts'));
/** What the app says; a screen that names a reason of its own says this in its place, never a reason about access. */
export const PRACTICE_ONLY = 'Practice only. The demo did not keep this.';
const listeners = new Set<() => void>();
export function onDemoPractice(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// A form that saves itself while somebody types says it once, not at every pause.
const SAVES_ITSELF = /\/rpc\/(?:save_(?:[a-z]+_)*form_draft|prepare_(?:[a-z]+_)*form)$/u;
const said = new Set<string>();

export function isDemoVisitorToken(token: string | null | undefined): boolean {
  return isSamplePersonaEmail(emailFromAccessToken(token));
}

const practiced = new Set<string>();
/** Whether this visit already made that save as practice: a screen that waits for it may go on. */
export function madeAsPractice(session: { access_token: string } | null | undefined, name: string): boolean {
  const token = session?.access_token;
  const visit = sessionIDFromAccessToken(token);
  return Boolean(visit) && isDemoVisitorToken(token) && practiced.has(`${visit} /rest/v1/rpc/${name}`);
}

function tell(token: string, path: string): void {
  const key = `${sessionIDFromAccessToken(token) ?? ''} ${path}`;
  practiced.add(key);
  if (SAVES_ITSELF.test(path)) {
    if (said.has(key)) return;
    said.add(key);
  }
  for (const listener of [...listeners]) listener();
}

/** Whether a save was refused as practice: nothing was kept, and the person's access is as it was. */
export function isDemoPractice(answer: unknown, depth = 0): boolean {
  if (!answer || typeof answer !== 'object' || depth > 3) return false;
  const { code, sqlState, hint, cause } = answer as { code?: unknown; sqlState?: unknown; hint?: unknown; cause?: unknown };
  return ((code === '42501' || sqlState === '42501') && hint === HINT) || isDemoPractice(cause, depth + 1);
}

/** For an answer that came another way than through the clients below: the encrypted route. */
export function tellDemoPractice(error: unknown, token: string | null | undefined, path: string): void {
  if (token && isDemoPractice(error) && isDemoVisitorToken(token)) tell(token, path);
}

// A file is refused by its rules, which carry no hint. For one of these people
// a refused upload or removal is always practice.
function isRefusedFile(status: number, body: string): boolean {
  if (status === 401 || status === 403) return true;
  try { return String((JSON.parse(body) as { statusCode?: unknown } | null)?.statusCode) === '403'; } catch {
    return false; // swallow-ok: an unreadable answer is no refusal, and its own reader reports it
  }
}

export function demoPracticeFetch<T extends typeof fetch>(backendUrl: string, transport: T): T {
  const root = backendUrl.replace(/\/$/, '');
  const wrapped: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const request = typeof input === 'object' && 'headers' in input ? input : null;
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const path = url.startsWith(`${root}/`) ? url.slice(root.length).replace(/[?#].*$/u, '') : '';
    const file = /^\/storage\/v1\/object\/(?!sign\/|list\/|info\/)/u.test(path);
    if (method === 'GET' || method === 'HEAD' || (!file && !path.startsWith('/rest/v1/'))) return transport(input, init);
    const token = new Headers(init?.headers ?? request?.headers).get('Authorization')?.replace(/^Bearer /iu, '') ?? null;
    if (!token || !isDemoVisitorToken(token)) return transport(input, init);
    if (ANSWERED_HERE.has(path)) {
      tell(token, path);
      return new Response(JSON.stringify({ code: '42501', details: null, hint: HINT, message: 'Practice only' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    const response = await transport(input, init);
    if (response.ok) return response;
    // Read once and handed on whole, as stepUpOffer.ts does.
    const body = await response.text();
    if (file) { if (isRefusedFile(response.status, body)) tell(token, path); } else {
      try { tellDemoPractice(JSON.parse(body), token, path); } catch { /* swallow-ok: an unreadable answer names no practice, and its own reader reports it */ }
    }
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
  // Keeps what the wrapped transport carries (requestIdFetch.ts).
  return Object.assign(wrapped, transport);
}
