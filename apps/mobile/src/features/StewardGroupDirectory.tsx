import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Body, Button, Card, Heading, Notice, StateMessage } from '../components/ui';
import { staffAuthorityScopeKey, staffDeskHomeRole } from '../lib/hatFunctions';
import { resumeDraftReadsFailed, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { placementHat, type PlacementHat } from '../services/groupPlacements';
import { loadStewardGroupPage, type StewardGroup, type StewardGroupPage } from '../services/stewardGroupDirectory';
import { useApp } from '../state/AppProvider';
import { GroupPeopleCard } from './GroupPeopleCard';

const COPY = {
  en: {
    title: 'Your groups', open: 'Browse groups', close: 'Close group list', up: 'Go up one group', previous: 'Previous',
    loading: 'Loading groups', waiting: 'Getting groups in your assigned area.',
    unassigned: 'You have no assigned groups yet.', empty: 'No groups to show here.',
    denied: 'This sign-in does not have permission to load groups. Sign in again to check your access.',
    timeout: 'The connection took too long. Try again.', unavailable: 'Groups could not be loaded. Try again.',
  },
  es: {
    title: 'Tus grupos', open: 'Explorar grupos', close: 'Cerrar la lista de grupos', up: 'Subir un nivel', previous: 'Anterior',
    loading: 'Cargando grupos', waiting: 'Buscando los grupos que tienes asignados.',
    unassigned: 'Todavía no tienes grupos asignados.', empty: 'No hay grupos para mostrar aquí.',
    denied: 'Esta sesión no tiene permiso para cargar los grupos. Vuelve a iniciar sesión para comprobar tu acceso.',
    timeout: 'La conexión tardó demasiado. Inténtalo de nuevo.', unavailable: 'No se pudieron cargar los grupos. Inténtalo de nuevo.',
  },
};

// #9491: Stewards and officers (coordinator, advisor, president) can be
// assigned groups; the reader answers every group assigned under a held hat.
const GROUP_DIRECTORY_HATS: ReadonlySet<string> = new Set(['steward', 'coordinator', 'advisor', 'vp']);

// UX-UNIONGROUND-DEVELOPER-TEXT-REMAINING-SCREENS-20261204 (#12333): a group's
// kind is text the organization stored (for example `department`, or the demo's
// `Chapter / Capítulo`). The card shows it as a word in the reader's language:
// a known kind is translated, an English / Spanish pair shows its own side, and
// any other kind is shown as the organization wrote it.
const GROUP_KINDS: Record<string, { en: string; es: string }> = {
  union: { en: 'Union', es: 'Sindicato' },
  local: { en: 'Local', es: 'Local' },
  council: { en: 'Council', es: 'Consejo' },
  region: { en: 'Region', es: 'Región' },
  district: { en: 'District', es: 'Distrito' },
  chapter: { en: 'Campaign', es: 'Campaña' },
  unit: { en: 'Unit', es: 'Unidad' },
  'bargaining unit': { en: 'Bargaining unit', es: 'Unidad de negociación' },
  worksite: { en: 'Worksite', es: 'Centro de trabajo' },
  department: { en: 'Department', es: 'Departamento' },
  division: { en: 'Division', es: 'División' },
  office: { en: 'Office', es: 'Oficina' },
  shift: { en: 'Shift', es: 'Turno' },
};

// Tooling ledger 1080: a name such as "Maintenance / Operations" is one name,
// not an English / Spanish pair. A kind splits into its two sides only when one
// side is a known kind word in either language (accents and case ignored).
const foldKind = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_-]+/g, ' ').trim();
const KNOWN_KIND_WORDS = new Set(Object.entries(GROUP_KINDS).flatMap(([key, words]) => [key, foldKind(words.en), foldKind(words.es)]));

export function groupKindLabel(kind: string, language: 'en' | 'es'): string {
  const text = kind.trim();
  const known = GROUP_KINDS[text.toLowerCase().replace(/[\s_-]+/g, ' ')];
  if (known) return known[language];
  const pair = text.split(' / ').map((side) => side.trim());
  if (pair.length === 2 && pair[0] && pair[1] && pair.some((side) => KNOWN_KIND_WORDS.has(foldKind(side)))) return pair[language === 'es' ? 1 : 0]!;
  return text;
}

// `chapterAdmin`: on the Chapter admin screen, for a chapter's own Admin. An
// organization Admin has the Organization groups screen instead.
export function StewardGroupDirectory({ chapterAdmin = false }: { chapterAdmin?: boolean }) {
  const app = useApp();
  const providerReadRefused = useSyncExternalStore(
    subscribeResumeDrafts,
    () => resumeDraftReadsFailed() === 'refused',
    () => false,
  );
  const hat = staffDeskHomeRole(app);
  if (
    !app.session
    || !app.organizationID
    || app.locked
    || app.assuranceUnavailable
    || app.privacyCovered
    || app.sessionRestrictionPending
    || !hat
    || !(chapterAdmin ? hat === 'admin' && !app.organizationRoles.includes('admin') : GROUP_DIRECTORY_HATS.has(hat))
  ) return null;
  if (providerReadRefused) return <DirectoryRefusedCard />;
  const scope = staffAuthorityScopeKey(app, [hat]);
  // #9491: a Coordinator, President or chapter Admin changes who is in the departments and groups they open here.
  const placing = placementHat(hat);
  return <DirectoryCard key={scope} officer={placing ? { organizationId: app.organizationID, hat: placing } : null} />;
}

function DirectoryRefusedCard() {
  const { refresh, refreshing } = useApp();
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const [retrying, setRetrying] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  async function retry() {
    if (inFlight.current || refreshing) return;
    inFlight.current = true;
    setRetrying(true);
    try {
      await refresh?.('user-refresh');
    } finally {
      inFlight.current = false;
      if (mounted.current) setRetrying(false);
    }
  }
  return <Card>
    <Heading level={2}>{copy.title}</Heading>
    <Notice>{copy.denied}</Notice>
    <Button label={t('Try again')} variant="secondary" busy={retrying || Boolean(refreshing)} onPress={() => { void retry(); }} />
  </Card>;
}

type PlacingOfficer = { organizationId: string; hat: PlacementHat };

function DirectoryCard({ officer }: { officer: PlacingOfficer | null }) {
  const { language } = useNativeUi();
  const copy = COPY[language];
  const [open, setOpen] = useState(false);
  return <Card>
    <Heading level={2}>{copy.title}</Heading>
    <Button label={open ? copy.close : copy.open} variant="secondary" onPress={() => setOpen((value) => !value)} />
    {open ? <DirectoryBrowser officer={officer} /> : null}
  </Card>;
}

type Frame = { group: StewardGroup | null; cursors: (string | null)[] };

function OfficerGroupPeople({ officer, group }: { officer: PlacingOfficer; group: StewardGroup }) {
  const writer = useBusinessWriter();
  return <GroupPeopleCard writer={writer} organizationId={officer.organizationId} hat={officer.hat} group={group} />;
}

function DirectoryBrowser({ officer }: { officer: PlacingOfficer | null }) {
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const [trail, setTrail] = useState<Frame[]>([{ group: null, cursors: [null] }]);
  const [revision, setRevision] = useState(0);
  const [denied, setDenied] = useState(false);
  const [result, setResult] = useState<{ trail: Frame[]; revision: number; page: StewardGroupPage } | null>(null);
  const { group, cursors } = trail[trail.length - 1]!;
  const parent = group?.id ?? null;
  const after = cursors.at(-1) ?? null;
  const page: StewardGroupPage | null = denied ? { ok: false, reason: 'denied' }
    : result?.trail === trail && result.revision === revision ? result.page : null;
  useEffect(() => {
    if (denied) return undefined;
    let active = true;
    void loadStewardGroupPage(parent, after).then((next) => {
      if (!active) return;
      if (!next.ok && next.reason === 'denied') {
        // Clear any drilled-in group names, parent IDs, and cursors on refusal.
        setTrail([{ group: null, cursors: [null] }]);
        setResult(null);
        setDenied(true);
        return;
      }
      setResult({ trail, revision, page: next });
    });
    return () => { active = false; };
  }, [parent, after, trail, revision, denied]);

  const changePage = (next: Frame['cursors']) => setTrail([...trail.slice(0, -1), { group, cursors: next }]);
  const retry = () => {
    setDenied(false);
    setRevision((value) => value + 1);
  };
  return <>
    {!denied && group ? <>
      <Heading level={3} fitWords>{group.name}</Heading>
      <Button label={copy.up} variant="secondary" onPress={() => setTrail(trail.slice(0, -1))} />
    </> : null}
    {page === null ? <StateMessage title={copy.loading} body={copy.waiting} compact /> : !page.ok ? <>
      <Notice>{copy[page.reason]}</Notice>
      <Button label={t('Try again')} variant="secondary" onPress={retry} />
    </> : page.groups.length ? page.groups.map((entry) => <Card key={entry.id}>
      <Button label={entry.name} fitWords variant="secondary" onPress={() => setTrail([...trail, { group: entry, cursors: [null] }])} />
      <Body muted fitWords>{groupKindLabel(entry.kind, language)}</Body>
    </Card>) : <StateMessage title={copy.title} body={group ? copy.empty : copy.unassigned} compact />}
    {!denied && cursors.length > 1 ? <Button label={copy.previous} variant="secondary" onPress={() => changePage(cursors.slice(0, -1))} /> : null}
    {!denied && page?.ok && page.next ? <Button label={t('Next')} variant="secondary" onPress={() => changePage([...cursors, page.next])} /> : null}
    {officer && !denied && group && page?.ok ? <OfficerGroupPeople key={group.id} officer={officer} group={group} /> : null}
  </>;
}
