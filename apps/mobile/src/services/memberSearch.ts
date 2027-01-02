// Live member search for the native apps
// (BUG-UNIONGROUND-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113,
// #8630). Each source is bounded and reads under the person's row-level
// security. Cases come from the dashboard, and ballots use Voting's list.
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { loadFormTemplates, startableFormTemplates, type FormTemplate } from './memberForms';
import { formTemplateScopeField, readWithTemplateScope, savedFormName } from '../lib/formTemplateScope';
import { getSupabaseClient, loadMobileBallots, type MobileBallot } from './supabase';

export type LiveSearchScope = 'cases' | 'forms' | 'events' | 'rights' | 'ballots';
export type LiveSearchSource = Exclude<LiveSearchScope, 'cases'>;
type RecordSearchSource = Exclude<LiveSearchSource, 'ballots'>;

export type LiveSearchRow = {
  id: string;
  scope: LiveSearchScope;
  title: string;
  body: string;
  href?: string;
  // Keep a timed event's instant until Search has the open group's clock.
  eventDay?: string | null;
  eventStartsAtMs?: number | null;
  formStatusKey?: FormStatusLabel;
  ballot?: { closesAtMs: number | null; closed: boolean; titleEs?: string };
  // A saved form: its template name in English and in Spanish and the English
  // label of a known status; null for any means the screen says it is
  // unavailable, never the stored key or status (#9529).
  form?: { name: string | null; nameEs: string | null; status: FormStatusLabel | null };
};

export type LiveSearchIndex = {
  rows: LiveSearchRow[];
  // Sources whose read failed; the screen names them instead of reading their
  // silence as "no matches".
  unavailable: LiveSearchSource[];
};

// The most rows one source contributes; the screen says when a source is full.
export const LIVE_SEARCH_SOURCE_LIMIT = 100;
const SNIPPET_LENGTH = 160;

type Row = Record<string, unknown>;

function words(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function snippet(value: unknown): string {
  const text = words(value);
  return text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH - 1).trimEnd()}…` : text;
}

type SearchTemplates = { en: readonly FormTemplate[]; es: readonly FormTemplate[] };

// My forms' status words (formStatusLabel), so a form reads the same in both
// places; a status the app does not know has no label here.
type FormStatusLabel = 'Draft' | 'Returned to you' | 'Submitted' | 'In review' | 'Approved';
const FORM_STATUS: Record<string, FormStatusLabel> = { draft: 'Draft', returned: 'Returned to you', submitted: 'Submitted', in_review: 'In review', approved: 'Approved' };

function formStatus(status: string): FormStatusLabel | null {
  return Object.hasOwn(FORM_STATUS, status) ? FORM_STATUS[status] ?? null : null;
}

// A saved form's name as My forms finds it: its pinned template version, then
// the current startable template with its key unless the form names its scope
// (#9300); null when neither names it.
function formName(templates: readonly FormTemplate[], form: { templateKey: string; templateVersion: number; templateScope?: string }): string | null {
  return savedFormName(form, templates, startableFormTemplates(templates)) || null;
}

export function liveSearchRowsFrom(source: RecordSearchSource, data: Row[], templates: SearchTemplates = { en: [], es: [] }): LiveSearchRow[] {
  return data.flatMap((row): LiveSearchRow[] => {
    const id = words(row.id);
    if (!id) return [];
    switch (source) {
      case 'forms': {
        const templateVersion = Number(row.template_version);
        const form = { templateKey: words(row.template_key), templateVersion: Number.isInteger(templateVersion) ? templateVersion : -1, ...formTemplateScopeField(row) };
        const name = formName(templates.en, form);
        const status = formStatus(words(row.status));
        return [{
          id: `forms:${id}`,
          scope: 'forms',
          title: name ?? '',
          body: status ?? '',
          href: '/feature/forms',
          form: { name, nameEs: formName(templates.es, form), status },
          ...(status ? { formStatusKey: status } : {}),
        }];
      }
      case 'events': {
        const title = words(row.title);
        // Feed visibility does not imply access to the focused workflow route.
        if (!title) return [];
        const eventDay = words(row.event_date) || null;
        const eventStartsAtMs = eventDay ? null : parseDatabaseTimestamp(row.starts_at)?.getTime() ?? null;
        return [{ id: `events:${id}`, scope: 'events', title, body: words(row.location), eventDay, eventStartsAtMs, href: '/feature/events' }];
      }
      case 'rights': {
        const title = words(row.title);
        const slug = typeof row.slug === 'string' ? row.slug : '';
        const href = slug ? `/feature/rights?source=${encodeURIComponent(`kb:${slug}`)}` : '/feature/rights';
        return title ? [{ id: `rights:${id}`, scope: 'rights', title: row.article_ref ? `${words(row.article_ref)} · ${title}` : title, body: snippet(row.body), href }] : [];
      }
    }
  });
}

export function liveBallotSearchRowsFrom(ballots: readonly Pick<MobileBallot, 'id' | 'title' | 'titleEs' | 'closesAt' | 'closed'>[]): LiveSearchRow[] {
  return ballots.flatMap(({ id, title, titleEs, closesAt, closed }) => {
    const label = words(title);
    const spanishTitle = words(titleEs);
    const closesAtMs = parseDatabaseTimestamp(closesAt)?.getTime() ?? null;
    return id && label ? [{
      id: `ballots:${id}`, scope: 'ballots', title: label, body: '', href: '/feature/voting',
      ballot: { closesAtMs, closed, ...(spanishTitle ? { titleEs: spanishTitle } : {}) },
    }] : [];
  });
}

async function read(source: LiveSearchSource): Promise<LiveSearchRow[]> {
  // Voting owns the retention and participation rules. Search must not send
  // someone to a ballot that its destination has left out of the list.
  if (source === 'ballots') return liveBallotSearchRowsFrom(await loadMobileBallots());
  const client = getSupabaseClient();
  if (!client) throw new Error('The secure mobile backend is not configured.');
  // #12411: archived drafts are not searched. Each form's template scope is
  // read too (#9300), and without it on a server that has none yet.
  const forms = (columns: string) => client.from('member_forms').select(columns).neq('status', 'archived')
    .order('updated_at', { ascending: false }).limit(LIVE_SEARCH_SOURCE_LIMIT);
  const query = source === 'forms'
    ? readWithTemplateScope('id,template_key,template_version,status,updated_at', forms)
    : (source === 'events'
      ? client.from('member_events').select('id,title,starts_at,event_date,location')
        .order('sort_at', { ascending: false }).order('id', { ascending: false })
      : client.from('member_kb_articles').select('id,slug,title,article_ref,body,updated_at').eq('status', 'published').eq('is_sample', false).order('updated_at', { ascending: false })
    ).limit(LIVE_SEARCH_SOURCE_LIMIT);
  // Forms are named from the template registry, in both languages so the
  // screen relabels without reading again; when it does not load, forms are
  // reported as not searched, not shown unnamed.
  const [{ data, error }, templates] = await Promise.all([
    query,
    source === 'forms'
      ? Promise.all([loadFormTemplates('en'), loadFormTemplates('es')]).then(([en, es]) => ({ en, es }))
      : Promise.resolve(undefined),
  ]);
  if (error) throw error;
  return liveSearchRowsFrom(source, Array.isArray(data) ? data as Row[] : [], templates);
}

export const LIVE_SEARCH_SOURCES: readonly LiveSearchSource[] = ['forms', 'events', 'rights', 'ballots'];

export async function loadLiveSearchIndex(): Promise<LiveSearchIndex> {
  const settled = await Promise.allSettled(LIVE_SEARCH_SOURCES.map(read));
  const index: LiveSearchIndex = { rows: [], unavailable: [] };
  settled.forEach((result, at) => {
    const source = LIVE_SEARCH_SOURCES[at];
    if (!source) return;
    if (result.status === 'fulfilled') index.rows.push(...result.value);
    else index.unavailable.push(source);
  });
  return index;
}
