import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { LengthCounter } from '../components/LengthCounter';
import { SavedWorkCheckFailed } from '../components/SavedWorkCheckFailed';
import { Text, TextInput } from '../components/Text';
import { Body, Button, ButtonRow, Card, Heading, Notice, Screen, StateMessage } from '../components/ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { compareLabels } from '../lib/compareText';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { withReadDeadline } from '../lib/readDeadline';
import { useRetainedDraftKey } from '../lib/resumeDraftHolder';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { businessRpcProvenance } from '../services/businessWriters';
import {
  classifyOrganizationGroupError,
  createOrganizationGroup,
  GROUP_KIND_MAX,
  GROUP_NAME_MAX,
  isValidOrganizationGroupKind,
  isValidOrganizationGroupName,
  listAdminOrganizationGroupChildren,
  revalidateOrganizationGroupPath,
  trimGroupInput,
  type AdminOrganizationGroup,
  type AdminOrganizationGroupPage,
  type CreateOrganizationGroupInput,
  type OrganizationGroupErrorKind,
} from '../services/organizationGroups';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { typeface } from '../theme/typeface';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { ChapterMoveView } from './ChapterMoveView';
import { GroupOfficersCard } from './GroupOfficersCard';
import { GroupPeopleCard } from './GroupPeopleCard';
import { GroupSettingsCard } from './GroupSettingsCard';
import { groupKindLabel } from './StewardGroupDirectory';

const COPY = {
  en: {
    title: 'Organization groups',
    sub: 'Browse the group tree. Open a campaign, unit or a group inside it to add a group with your own kind name.',
    needsChapter: 'A group can be added once the organization has a campaign.',
    subHome: 'Open a group to see what is inside it.',
    inside: 'Campaigns and groups',
    addAbove: 'Add a group above campaigns',
    move: 'Move',
    moveOne: (chapter: string) => `Move ${chapter}`,
    path: 'Group path',
    all: 'All groups',
    loading: 'Loading groups',
    loadingBody: 'Getting groups in your organization.',
    loadingWork: 'Loading your work',
    retry: 'Try again',
    discard: 'Discard',
    emptyTitle: 'No groups here yet',
    empty: 'There are no groups here yet.',
    previous: 'Previous',
    next: 'Next',
    page: (page: number) => `Page ${page}`,
    chooseParent: 'Open a campaign or a group inside it before adding a group. Campaigns and units keep their existing editors.',
    pathMoved: 'This group moved or is no longer at this path. Open it from the group list to continue.',
    add: 'Add group',
    name: 'Group name',
    kind: 'Group kind',
    limits: `Name: up to ${GROUP_NAME_MAX} characters. Kind: up to ${GROUP_KIND_MAX} characters.`,
    invalidFields: 'Use the stated name and kind limits, with a letter or number in the name and no control or invisible characters.',
    required: 'Enter a group name and kind before adding it.',
    reloadFirst: 'Read this group again before adding a group.',
    saving: 'Wait for the current action to finish.',
    pendingCheck: 'Confirm the pending save before moving to another group.',
    retrySave: 'Retry save',
    saved: (name: string) => `Group added: ${name}.`,
    savedSpoken: 'Group added.',
    savedStale: BUSINESS_SAVED_STALE,
    unavailableTitle: 'Organization groups unavailable',
    read: {
      denied: 'An organization Admin with two-step sign-in is required. Confirm your role and sign-in, then try again.',
      unavailable: 'Group management is not available on this app yet.',
      error: 'The groups could not be read. Try again.',
      invalid: 'The group could not be opened. Return to the group list and try again.',
      conflict: 'The group could not be opened. Try again.',
    } satisfies Record<OrganizationGroupErrorKind, string>,
    save: {
      denied: 'An organization Admin with two-step sign-in is required. Your words are kept. Confirm your role and sign-in, then try again.',
      unavailable: 'Group management is not available on this app yet. Your words are kept.',
      invalid: 'Use a name and kind within the stated limits, with a letter or number in the name and no control or invisible characters. Your words are kept.',
      conflict: 'This group already exists with different details. Your words are kept; return to the group list and check it before adding another.',
      error: 'The save could not be confirmed. Your words are kept and locked. Retry save to check the same group without adding it twice.',
      verifyError: 'The group could not be checked before saving. Your words are kept. Try again.',
    } satisfies Record<OrganizationGroupErrorKind | 'verifyError', string>,
  },
  es: {
    title: 'Grupos de la organización',
    sub: 'Explora el árbol de grupos. Abre una campaña, una unidad o un grupo dentro de ellas para añadir un grupo con tu propio nombre de tipo.',
    needsChapter: 'Podrás añadir un grupo cuando la organización tenga una campaña.',
    subHome: 'Abre un grupo para ver qué hay dentro.',
    inside: 'Campañas y grupos',
    addAbove: 'Añadir un grupo por encima de las campañas',
    move: 'Mover',
    moveOne: (chapter: string) => `Mover ${chapter}`,
    path: 'Ruta del grupo',
    all: 'Todos los grupos',
    loading: 'Cargando grupos',
    loadingBody: 'Buscando los grupos de tu organización.',
    loadingWork: 'Cargando tu trabajo',
    retry: 'Intentar de nuevo',
    discard: 'Descartar',
    emptyTitle: 'Todavía no hay grupos aquí',
    empty: 'Todavía no hay grupos aquí.',
    previous: 'Anterior',
    next: 'Siguiente',
    page: (page: number) => `Página ${page}`,
    chooseParent: 'Abre una campaña o un grupo dentro de ella antes de añadir un grupo. Las campañas y las unidades conservan sus editores actuales.',
    pathMoved: 'Este grupo se movió o ya no está en esta ruta. Ábrelo desde la lista de grupos para continuar.',
    add: 'Añadir grupo',
    name: 'Nombre del grupo',
    kind: 'Tipo de grupo',
    limits: `Nombre: hasta ${GROUP_NAME_MAX} caracteres. Tipo: hasta ${GROUP_KIND_MAX} caracteres.`,
    invalidFields: 'Respeta los límites indicados para el nombre y el tipo, con al menos una letra o un número en el nombre y sin caracteres de control ni invisibles.',
    required: 'Escribe un nombre y un tipo de grupo antes de añadirlo.',
    reloadFirst: 'Vuelve a leer este grupo antes de añadir otro.',
    saving: 'Espera a que termine la acción actual.',
    pendingCheck: 'Confirma el guardado pendiente antes de ir a otro grupo.',
    retrySave: 'Reintentar guardado',
    saved: (name: string) => `Grupo añadido: ${name}.`,
    savedSpoken: 'Grupo añadido.',
    savedStale: 'El cambio se guardó. Vuelve a abrir esta pantalla para verlo.',
    unavailableTitle: 'Grupos de la organización no disponibles',
    read: {
      denied: 'Se requiere el rol de Administrador/a de la organización con verificación en dos pasos. Confirma tu rol e inicio de sesión e inténtalo de nuevo.',
      unavailable: 'La administración de grupos aún no está disponible en esta aplicación.',
      error: 'No se pudieron leer los grupos. Inténtalo de nuevo.',
      invalid: 'No se pudo abrir el grupo. Vuelve a la lista de grupos e inténtalo de nuevo.',
      conflict: 'No se pudo abrir el grupo. Inténtalo de nuevo.',
    } satisfies Record<OrganizationGroupErrorKind, string>,
    save: {
      denied: 'Se requiere el rol de Administrador/a de la organización con verificación en dos pasos. Se conserva lo que escribiste. Confirma tu rol e inicio de sesión e inténtalo de nuevo.',
      unavailable: 'La administración de grupos aún no está disponible en esta aplicación. Se conserva lo que escribiste.',
      invalid: 'Usa un nombre y un tipo dentro de los límites indicados, con al menos una letra o un número en el nombre y sin caracteres de control ni invisibles. Se conserva lo que escribiste.',
      conflict: 'Este grupo ya existe con otros datos. Se conserva lo que escribiste; vuelve a la lista y compruébalo antes de añadir otro.',
      error: 'No se pudo confirmar el guardado. Se conserva y bloquea lo que escribiste. Reintenta el guardado para comprobar el mismo grupo sin añadirlo dos veces.',
      verifyError: 'No se pudo comprobar el grupo antes de guardar. Se conserva lo que escribiste. Inténtalo de nuevo.',
    } satisfies Record<OrganizationGroupErrorKind | 'verifyError', string>,
  },
} as const;

// The organization has one top group, so the screen opens on what is inside it
// and never names it in the path (#9491).
const homeLength = (trail: readonly AdminOrganizationGroup[]) => (trail[0]?.level === 'top' ? 1 : 0);
// Regions and districts first, then the chapters, each by name.
const ordered = (page: AdminOrganizationGroupPage, language: string) => page.canArrange
  ? [...page.items].sort((a, b) => Number(a.level !== 'above') - Number(b.level !== 'above') || compareLabels(a.name, b.name, language))
  : page.items;

type SaveFailureKey = OrganizationGroupErrorKind | 'verifyError';

function isSaveFailureKey(value: string | null): value is SaveFailureKey {
  return value !== null && Object.hasOwn(COPY.en.save, value);
}

type PathReadOutcome =
  | { cancelled: true }
  | { cancelled?: false; mismatch: true }
  | { cancelled?: false; mismatch: false; freshTrail: AdminOrganizationGroup[] | null; page: AdminOrganizationGroupPage };

// Scope-keyed reactive sequence incremented when any settled save catches an
// access denial, so a remounted browser on root fallback or another parent
// observes a current-scope late refusal independently of draft visibility.
const writeDenialSeqByScope = new Map<string, number>();
const writeDenialListeners = new Set<() => void>();
let writeDenialCounter = 0;

function subscribeWriteDenials(listener: () => void) {
  writeDenialListeners.add(listener);
  return () => { writeDenialListeners.delete(listener); };
}

function readWriteDenialSeq(scope: string | null): number {
  return scope ? writeDenialSeqByScope.get(scope) ?? 0 : 0;
}

function recordWriteDenial(scope: string) {
  writeDenialCounter += 1;
  writeDenialSeqByScope.set(scope, writeDenialCounter);
  for (const listener of writeDenialListeners) listener();
}

type ReadResult =
  | { trailKey: string; cursorsKey: string; revision: number; page: AdminOrganizationGroupPage; failure?: undefined }
  | { trailKey: string; cursorsKey: string; revision: number; page?: undefined; failure: OrganizationGroupErrorKind };

type GroupLocationDraft = {
  trail: AdminOrganizationGroup[];
};

type GroupCreateDraft = {
  parentId: string;
  name: string;
  kind: string;
};

const EMPTY_LOCATION: GroupLocationDraft = { trail: [] };
const EMPTY_DRAFT: GroupCreateDraft = { parentId: '', name: '', kind: '' };

const locationSurface = defineRetainedSurface<Held<GroupLocationDraft>>('organization-groups-location');
const draftSurface = defineRetainedSurface<Held<GroupCreateDraft>>('organization-groups-draft');

// #9491 S6a: Organization administrators browse the nested group tree and add
// custom groups inside a chapter, unit, or any group under one. In-flight or
// unconfirmed work stays in the organization-scoped retained holder across
// same-login foreground revalidation; every restored or refreshed path is
// revalidated edge-by-edge from root, and any read or write access denial
// conceals all cached names, receipts, and editor controls until re-read from root.
export function OrganizationGroupsScreen() {
  const { language } = useNativeUi();
  const copy = COPY[language];
  const { mode, session, organizationID, organizationRoles, locked, assuranceUnavailable, sessionRestricted } = useApp();

  if (mode === 'booting') {
    return (
      <Screen>
        <Heading fitWords>{copy.title}</Heading>
        <StateMessage loading compact title={copy.loading} body={copy.loadingBody} />
      </Screen>
    );
  }

  const allowed = mode === 'authenticated'
    && Boolean(session?.user?.id)
    && Boolean(organizationID)
    && organizationRoles.includes('admin')
    && !locked
    && !assuranceUnavailable
    && !sessionRestricted;

  if (!allowed || !organizationID) {
    return (
      <Screen>
        <Heading fitWords>{copy.title}</Heading>
        <StateMessage title={copy.unavailableTitle} body={copy.read.denied} />
      </Screen>
    );
  }

  const scopeKey = JSON.stringify([session?.user?.id ?? null, organizationID, mode, locked, assuranceUnavailable, sessionRestricted]);
  return <OrganizationGroupsBrowser key={scopeKey} organizationId={organizationID} />;
}

function OrganizationGroupsBrowser({ organizationId }: { organizationId: string }) {
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const theme = useTheme();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, organizationId);
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const formReveal = block('organization-groups-add', { dock: true });
  const settingsReveal = block('organization-groups-settings', { dock: true });
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`organization-groups:${organizationId}`);

  const app = useApp();
  const currentScope = useRetainedDraftKey(app, draftSurface, 'create', 'organization')?.scope ?? null;
  const scopeRef = useRef(currentScope);
  scopeRef.current = currentScope;
  const readScopeDenial = useCallback(() => readWriteDenialSeq(currentScope), [currentScope]);
  const scopeDenialSeq = useSyncExternalStore(subscribeWriteDenials, readScopeDenial, () => 0);

  const alive = useRef(true);
  const writing = useRef(false);
  const localSaveOwned = useRef(false);
  const observedSending = useRef(false);
  const accessEpoch = useRef(0);
  const revalidatedDenialSeq = useRef(readWriteDenialSeq(currentScope));

  const [trail, setTrail] = useState<AdminOrganizationGroup[]>([]);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [verifyPath, setVerifyPath] = useState(false);
  const [result, setResult] = useState<ReadResult | null>(null);
  const [deniedSource, setDeniedSource] = useState<null | 'read' | 'write'>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [rootConfirmed, setRootConfirmed] = useState(false);
  const [locationSettled, setLocationSettled] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pathNotice, setPathNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ chapterId: string; name: string } | null>(null);
  const [movedNotice, setMovedNotice] = useState<string | null>(null);

  const trailRef = useRef(trail);
  trailRef.current = trail;

  const denied = deniedSource !== null;
  const currentParent = trail.at(-1) ?? null;
  const home = homeLength(trail);
  const atHome = trail.length === home;
  const parentId = currentParent?.id ?? null;
  const afterId = cursors.at(-1) ?? null;
  const trailKey = trail.map((item) => item.id).join('/');
  const cursorsKey = cursors.map((item) => item ?? '').join('/');
  const exact = !denied && result && result.trailKey === trailKey && result.cursorsKey === cursorsKey && result.revision === revision
    ? result
    : null;
  const samePlace = !denied && result && result.trailKey === trailKey && result.cursorsKey === cursorsKey
    ? result
    : null;
  const current = exact ?? (refreshing && samePlace?.page ? samePlace : null);
  const page = current?.page ?? null;

  const location = useRetainedDraft<GroupLocationDraft>({
    surface: locationSurface,
    item: 'location',
    empty: EMPTY_LOCATION,
    fresh: rootConfirmed && !denied,
    scope: 'organization',
  });
  const needsLocationRestore = !denied && !locationSettled && location.shown && location.value.trail.length > 0 && trail.length === 0;
  const draft = useRetainedDraft<GroupCreateDraft>({
    surface: draftSurface,
    item: 'create',
    empty: EMPTY_DRAFT,
    fresh: !denied && page !== null && Boolean(parentId) && !needsLocationRestore,
    scope: 'organization',
  });

  const refuseHeld = useRef((error: unknown) => {
    const authoritative = businessRpcProvenance(error)?.httpStatus === 403 ? { code: '42501' } : error;
    location.refused(authoritative);
    draft.refused(authoritative);
  });
  refuseHeld.current = (error: unknown) => {
    const authoritative = businessRpcProvenance(error)?.httpStatus === 403 ? { code: '42501' } : error;
    location.refused(authoritative);
    draft.refused(authoritative);
  };

  const syncLocationHeld = useRef((nextTrail: AdminOrganizationGroup[]) => {
    if (location.shown) location.set(nextTrail.length > 0 ? { trail: nextTrail } : EMPTY_LOCATION);
  });
  syncLocationHeld.current = (nextTrail: AdminOrganizationGroup[]) => {
    if (location.shown) location.set(nextTrail.length > 0 ? { trail: nextTrail } : EMPTY_LOCATION);
  };

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (denied) return undefined;
    let active = true;
    const activeTrail = trailRef.current;
    const startedDenialSeq = readWriteDenialSeq(scopeRef.current);
    const visit = { trailKey, cursorsKey, revision };
    void withReadDeadline((async (): Promise<PathReadOutcome> => {
      if (verifyPath && activeTrail.length > 0) {
        const verified = await revalidateOrganizationGroupPath(writer, organizationId, activeTrail, () => active);
        if (verified.status === 'cancelled') {
          return { cancelled: true };
        }
        if (verified.status === 'mismatch') {
          return { mismatch: true };
        }
        const loaded = await listAdminOrganizationGroupChildren(
          writer,
          organizationId,
          verified.trail.at(-1)!.id,
          afterId,
        );
        return { mismatch: false, freshTrail: verified.trail, page: loaded };
      }
      const loaded = await listAdminOrganizationGroupChildren(writer, organizationId, parentId, afterId);
      return { mismatch: false, freshTrail: null, page: loaded };
    })()).then(
      (outcome) => {
        if (!active || outcome.cancelled) return;
        setRefreshing(false);
        setVerifyPath(false);
        const baselineDenialSeq = parentId === null ? startedDenialSeq : revalidatedDenialSeq.current;
        if (readWriteDenialSeq(scopeRef.current) > baselineDenialSeq) {
          // A late write refusal arrived after this read's root check started;
          // conceal obsolete group details until access is reconfirmed from root.
          accessEpoch.current += 1;
          setSavedNotice(null);
          setPathNotice(null);
          setTrail([]);
          setCursors([null]);
          setRootConfirmed(false);
          setLocationSettled(false);
          setResult(null);
          setDeniedSource('write');
          return;
        }
        if (outcome.mismatch) {
          accessEpoch.current += 1;
          setSavedNotice(null);
          setPathNotice(copy.pathMoved);
          setLocationSettled(true);
          setTrail([]);
          setCursors([null]);
          setResult(null);
          syncLocationHeld.current([]);
          return;
        }
        if (outcome.freshTrail) {
          setTrail(outcome.freshTrail);
          syncLocationHeld.current(outcome.freshTrail);
        }
        setResult({ ...visit, page: outcome.page });
        if (parentId === null) {
          revalidatedDenialSeq.current = startedDenialSeq;
          setRootConfirmed(true);
        }
      },
      (error: unknown) => {
        if (!active) return;
        setRefreshing(false);
        const failure = classifyOrganizationGroupError(error);
        refuseHeld.current(error);
        if (failure === 'denied') {
          // Clear every cached group name, cursor, and receipt before showing the refusal.
          accessEpoch.current += 1;
          setSavedNotice(null);
          setPathNotice(null);
          setTrail([]);
          setCursors([null]);
          setVerifyPath(false);
          setRootConfirmed(false);
          setLocationSettled(false);
          setResult(null);
          setDeniedSource('read');
          return;
        }
        setResult({ ...visit, failure });
      },
    );
    return () => { active = false; };
  }, [denied, writer, organizationId, parentId, afterId, trailKey, cursorsKey, revision, verifyPath, copy.pathMoved]);

  useEffect(() => {
    if (denied || !location.shown || locationSettled) return;
    setLocationSettled(true);
    if (location.value.trail.length > 0 && trail.length === 0) {
      setVerifyPath(true);
      setTrail(location.value.trail);
      setCursors([null]);
    }
  }, [denied, location.shown, location.value.trail, locationSettled, trail.length]);

  const topGroup = trail.length === 0 && page?.items.length === 1 && page.items[0]?.level === 'top' ? page.items[0] : null;
  // The saved place is read first, so opening the top group never replaces it.
  const openTop = Boolean(topGroup) && !denied && (locationSettled || location.checkFailed);
  useEffect(() => {
    if (!openTop || !topGroup) return;
    setTrail([topGroup]);
    setCursors([null]);
  }, [openTop, topGroup]);

  const hasHeldDraft = draft.shown && Boolean(draft.value.parentId);
  const draftMatchesParent = Boolean(parentId) && (!hasHeldDraft || draft.value.parentId === parentId);
  const draftForOtherParent = hasHeldDraft && draft.value.parentId !== parentId;
  const otherParentPending = draftForOtherParent && draft.pending !== false;

  useEffect(() => {
    if (draft.shown && draftMatchesParent && draft.pending === 'sending') {
      observedSending.current = true;
      return;
    }
    if (observedSending.current && draft.shown && draftMatchesParent && draft.pending === false) {
      observedSending.current = false;
      if (!localSaveOwned.current && !draft.value.name && !draft.value.kind && !draft.failed) {
        setRevision((value) => value + 1);
      }
    }
  }, [draft.shown, draftMatchesParent, draft.pending, draft.value.name, draft.value.kind, draft.failed]);

  const sending = (draftMatchesParent && draft.pending === 'sending') || writing.current;
  const uncertain = draftMatchesParent && draft.pending === 'uncertain';
  const locked = sending || uncertain;
  const name = draft.shown && draftMatchesParent ? draft.value.name : '';
  const kind = draft.shown && draftMatchesParent ? draft.value.kind : '';
  const failure = draft.shown && draftMatchesParent ? draft.failed : null;
  const saveMessage = failure === 'practice' ? t(PRACTICE_ONLY)
    : isSaveFailureKey(failure) && (!uncertain || failure !== 'error') ? copy.save[failure] : null;
  const lateWriteDenial = !denied && currentScope !== null && scopeDenialSeq > revalidatedDenialSeq.current;
  const effectivelyDenied = denied || lateWriteDenial;

  useEffect(() => {
    if (!lateWriteDenial) return;
    observedSending.current = false;
    accessEpoch.current += 1;
    setRefreshing(false);
    setSavedNotice(null);
    setPathNotice(null);
    setTrail([]);
    setCursors([null]);
    setVerifyPath(false);
    setRootConfirmed(false);
    setLocationSettled(false);
    setResult(null);
    setDeniedSource('write');
  }, [lateWriteDenial]);

  useEffect(() => {
    if (pathNotice && draftMatchesParent && uncertain) {
      setPathNotice(null);
    }
  }, [pathNotice, draftMatchesParent, uncertain]);

  const nameValid = isValidOrganizationGroupName(name);
  const kindValid = isValidOrganizationGroupKind(kind);
  const valid = nameValid && kindValid;
  const navReason = uncertain ? copy.pendingCheck : sending ? copy.saving : undefined;
  const canAddHere = Boolean(!denied && (page?.canAdd || page?.canArrange) && parentId);
  // Each opened group with its whole path below the organization.
  const opened = trail.slice(home).map((group, index, steps) => ({ id: group.id, path: steps.slice(0, index + 1).map((step) => step.name).join(' / ') }));
  const region = page?.canArrange && !atHome ? opened.at(-1) ?? null : null;
  const submitDisabledReason = sending || refreshing
    ? copy.saving
    : !canAddHere
      ? copy.reloadFirst
      : otherParentPending
        ? copy.pendingCheck
        : !trimGroupInput(name) || !trimGroupInput(kind)
          ? copy.required
          : !valid
            ? copy.invalidFields
            : undefined;

  function updateDraft(patch: { name?: string; kind?: string }) {
    if (locked || refreshing || denied || otherParentPending || !draft.shown || !parentId) return;
    const base = draftMatchesParent ? draft.value : { parentId, name: '', kind: '' };
    const next: GroupCreateDraft = {
      parentId,
      name: patch.name ?? base.name,
      kind: patch.kind ?? base.kind,
    };
    if (next.name === '' && next.kind === '') {
      draft.set(EMPTY_DRAFT);
      return;
    }
    draft.set(next);
  }

  function navigate(nextTrail: AdminOrganizationGroup[], nextCursors: (string | null)[] = [null]) {
    if (locked || denied) return;
    const nextParentId = nextTrail.at(-1)?.id ?? null;
    const sameParent = nextParentId === parentId;
    setLocationSettled(true);
    setRefreshing(false);
    setSavedNotice(null);
    setMovedNotice(null);
    if (sameParent) {
      setVerifyPath(nextTrail.length > 0);
      setCursors(nextCursors);
      return;
    }
    setVerifyPath(false);
    setTrail(nextTrail);
    setCursors(nextCursors);
    if (draft.shown && draftMatchesParent) draft.discard();
    if (location.shown) location.set(nextTrail.length > 0 ? { trail: nextTrail } : EMPTY_LOCATION);
    if (!otherParentPending || (nextParentId && draft.shown && draft.value.parentId === nextParentId)) {
      setPathNotice(null);
    }
  }

  function retryFromRoot() {
    if (sending) return;
    revalidatedDenialSeq.current = readWriteDenialSeq(scopeRef.current);
    setDeniedSource(null);
    setRefreshing(false);
    setSavedNotice(null);
    setPathNotice(null);
    setVerifyPath(false);
    setRootConfirmed(false);
    setLocationSettled(false);
    setResult(null);
    setTrail([]);
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  function retryFailedRead() {
    if (sending) return;
    setVerifyPath(trail.length > 0);
    setRevision((value) => value + 1);
  }

  function returnToRootFromInvalid() {
    if (sending) return;
    setLocationSettled(true);
    setRefreshing(false);
    setVerifyPath(false);
    setSavedNotice(null);
    setResult(null);
    setTrail([]);
    setCursors([null]);
    if (location.shown) location.set(EMPTY_LOCATION);
  }

  function refreshList() {
    if (writing.current || draft.pending !== false || current === null || needsLocationRestore || denied) return;
    setRefreshing(true);
    setVerifyPath(trail.length > 0);
    setRevision((value) => value + 1);
  }

  function discardDraft() {
    if (sending || !draft.shown || draft.pending === 'sending') return;
    setSavedNotice(null);
    setPathNotice(null);
    draft.discard();
  }

  async function save() {
    if (
      writing.current
      || refreshing
      || denied
      || !draft.shown
      || !draftMatchesParent
      || otherParentPending
      || !canAddHere
      || !parentId
      || !valid
      || draft.pending === 'sending'
    ) return;
    const wasUncertain = draft.pending === 'uncertain';
    const activeTrail = trailRef.current;
    const attempt = draft.begin();
    if (!attempt) return;
    if (attempt.value.parentId !== parentId) {
      attempt.settle({ failed: 'invalid' });
      return;
    }
    writing.current = true;
    localSaveOwned.current = true;
    setSavedNotice(null);
    setPathNotice(null);
    const ticket = requests.capture();
    const epoch = accessEpoch.current;
    const attemptScope = scopeRef.current;
    const isOwner = () => alive.current && ticket.isCurrent() && epoch === accessEpoch.current;
    const payload: CreateOrganizationGroupInput = {
      id: attempt.key,
      parentId: attempt.value.parentId,
      name: trimGroupInput(attempt.value.name),
      kind: trimGroupInput(attempt.value.kind),
    };
    let dispatched = false;
    try {
      // Revalidate the displayed path from root before creating or replaying
      // so a moved unit never creates under an obsolete chapter breadcrumb.
      const verified = await withReadDeadline(revalidateOrganizationGroupPath(writer, organizationId, activeTrail, isOwner));
      if (verified.status === 'cancelled' || !isOwner()) {
        // Originating editor lost ownership during async preparation before
        // any write was sent: cancel without dispatching while preserving any
        // legitimate uncertain retry state or editable first-save draft.
        attempt.settle(wasUncertain ? 'uncertain' : { failed: '' });
        return;
      }
      if (verified.status === 'mismatch') {
        attempt.settle(wasUncertain ? 'uncertain' : { failed: 'verifyError' });
        if (alive.current && ticket.isCurrent()) {
          accessEpoch.current += 1;
          setRefreshing(false);
          setSavedNotice(null);
          setPathNotice(copy.pathMoved);
          setLocationSettled(true);
          setVerifyPath(false);
          setTrail([]);
          setCursors([null]);
          setResult(null);
          syncLocationHeld.current([]);
        }
        return;
      }
      if (!isOwner()) {
        attempt.settle(wasUncertain ? 'uncertain' : { failed: '' });
        return;
      }
      setTrail(verified.trail);
      syncLocationHeld.current(verified.trail);
      dispatched = true;
      await withReadDeadline(createOrganizationGroup(writer, organizationId, payload));
      attempt.settle('done');
      if (!isOwner()) return;
      const proof = await checkBusinessContinuation(writer, isOwner);
      if (proof === 'changed' || !isOwner()) return;
      const confirmedText = proof === 'current' ? copy.saved(payload.name) : copy.savedStale;
      setSavedNotice(confirmedText);
      // Drawn with the group's name; said without it.
      queueAnnouncement(proof === 'current' ? copy.savedSpoken : confirmedText);
      if (proof === 'current') setRevision((value) => value + 1);
    } catch (error: unknown) {
      const key = classifyOrganizationGroupError(error);
      // Only the create can be practice. A denied path recheck still hides the tree.
      if (dispatched && key === 'denied' && isDemoPractice(error)) {
        // Nothing was stored, so an earlier unconfirmed try does not keep the words locked.
        attempt.settle({ failed: 'practice', afterRead: { value: attempt.value, basis: '' } });
        return;
      }
      if (key === 'denied') {
        const settled = attempt.settle({ failed: 'denied' });
        if (settled && attemptScope) {
          recordWriteDenial(attemptScope);
        }
        if (alive.current && ticket.isCurrent()) {
          // Conceal the page, trail, receipt, and editor immediately on write
          // access denial while keeping the held draft/attempt hidden until
          // root-to-leaf authorization and path are reconfirmed.
          accessEpoch.current += 1;
          setRefreshing(false);
          setSavedNotice(null);
          setPathNotice(null);
          setTrail([]);
          setCursors([null]);
          setVerifyPath(false);
          setRootConfirmed(false);
          setLocationSettled(false);
          setResult(null);
          setDeniedSource('write');
        }
        return;
      }
      if (!dispatched && !isOwner()) {
        attempt.settle(wasUncertain ? 'uncertain' : { failed: '' });
        return;
      }
      // A lost response may have committed. Keep the original key and locked
      // payload through later refusals until confirmed, discarded, or retired.
      if (!dispatched && key === 'error') {
        attempt.settle(wasUncertain ? 'uncertain' : { failed: 'verifyError' });
      } else {
        attempt.settle(key === 'error' ? 'uncertain' : { failed: key });
      }
    } finally {
      writing.current = false;
      localSaveOwned.current = false;
    }
  }

  // The server refused this Admin while moving or assigning: read access again from the top.
  function accessEnded() {
    accessEpoch.current += 1;
    setMoving(null);
    setMovedNotice(null);
    setSavedNotice(null);
    setPathNotice(null);
    setTrail([]);
    setCursors([null]);
    setVerifyPath(false);
    setRootConfirmed(false);
    setLocationSettled(false);
    setResult(null);
    setDeniedSource('read');
  }

  // `message` names the chapter and the group; `spoken` says it without them.
  function chapterMoved(message: string, spoken: string) {
    setMoving(null);
    setMovedNotice(message);
    queueAnnouncement(spoken);
    setRevision((value) => value + 1);
  }

  const formVisible = Boolean(!effectivelyDenied && !needsLocationRestore && page !== null && (canAddHere || uncertain || saveMessage));
  const canSubmit = !effectivelyDenied && canAddHere && draft.shown && draftMatchesParent && !otherParentPending && valid && !sending && !refreshing;
  const dockNotices = uncertain || saveMessage || otherParentPending ? (
    <>
      {otherParentPending ? <Notice announce={false}>{copy.pendingCheck}</Notice> : null}
      {uncertain ? <Notice announce={false}>{copy.save.error}</Notice> : null}
      {saveMessage ? <Notice announce={false}>{saveMessage}</Notice> : null}
    </>
  ) : null;

  if (moving && !effectivelyDenied) {
    return (
      <ChapterMoveView
        key={moving.chapterId}
        writer={writer}
        organizationId={organizationId}
        chapter={moving}
        from={region}
        onBack={() => setMoving(null)}
        onMoved={chapterMoved}
        onDenied={accessEnded}
      />
    );
  }

  return (
    <Screen refreshing={refreshing} onRefresh={refreshList}>
      {relay}
      <Heading fitWords>{copy.title}</Heading>
      <Body muted>{home ? copy.subHome : copy.sub}</Body>
      {movedNotice && !effectivelyDenied ? <Body>{movedNotice}</Body> : null}

      {pathNotice && !effectivelyDenied ? (
        <Card>
          <Notice>{pathNotice}</Notice>
        </Card>
      ) : null}

      {!atHome && page !== null && !needsLocationRestore && !effectivelyDenied ? (
        <Card>
          <Heading level={3}>{copy.path}</Heading>
          <View style={styles.breadcrumbRow}>
            <Button
              label={copy.all}
              variant="secondary"
              fitWords
              disabled={locked}
              disabledReason={navReason}
              onPress={() => navigate(trail.slice(0, home))}
            />
            {trail.slice(home, -1).map((ancestor, index) => (
              <Button
                key={ancestor.id}
                label={ancestor.name}
                variant="secondary"
                fitWords
                disabled={locked}
                disabledReason={navReason}
                onPress={() => navigate(trail.slice(0, home + index + 1))}
              />
            ))}
          </View>
          {currentParent ? <Heading level={3} fitWords>{currentParent.name}</Heading> : null}
        </Card>
      ) : null}

      {effectivelyDenied ? (
        <Card>
          <Notice>{deniedSource === 'read' ? copy.read.denied : copy.save.denied}</Notice>
          <Button
            label={copy.retry}
            variant="secondary"
            disabled={sending}
            disabledReason={sending ? copy.saving : undefined}
            onPress={retryFromRoot}
          />
        </Card>
      ) : current === null || needsLocationRestore || topGroup ? (
        <StateMessage loading compact title={copy.loading} body={copy.loadingBody} />
      ) : current.failure ? (
        <Card>
          <Notice>{copy.read[current.failure]}</Notice>
          <Button
            label={copy.retry}
            variant="secondary"
            disabled={sending}
            disabledReason={sending ? copy.saving : undefined}
            onPress={retryFailedRead}
          />
          {current.failure === 'invalid' ? (
            <Button
              label={copy.all}
              variant="secondary"
              disabled={sending}
              disabledReason={sending ? copy.saving : undefined}
              onPress={returnToRootFromInvalid}
            />
          ) : null}
        </Card>
      ) : page ? (
        <>
          {!location.shown && location.checkFailed ? (
            <Card>
              <SavedWorkCheckFailed />
            </Card>
          ) : null}

          {region ? <Heading level={2}>{copy.inside}</Heading> : null}
          {page.items.length === 0 ? (
            <StateMessage compact title={copy.emptyTitle} body={copy.empty} />
          ) : (
            ordered(page, language).map((group) => (
              <Card key={group.id}>
                <Button
                  label={group.name}
                  variant="secondary"
                  fitWords
                  disabled={locked}
                  disabledReason={navReason}
                  onPress={() => navigate([...trail, group])}
                />
                <Body muted fitWords>{groupKindLabel(group.kind, language)}</Body>
                {page.canArrange && group.chapterId ? (
                  <Button
                    label={copy.move}
                    accessibilityLabel={copy.moveOne(group.name)}
                    variant="quiet"
                    disabled={locked}
                    disabledReason={navReason}
                    onPress={() => { setMovedNotice(null); setSavedNotice(null); setMoving({ chapterId: group.chapterId!, name: group.name }); }}
                  />
                ) : null}
              </Card>
            ))
          )}

          {page.hasMore || cursors.length > 1 ? (
            <Card>
              <Body muted>{copy.page(cursors.length)}</Body>
              <ButtonRow>
                {cursors.length > 1 ? (
                  <Button
                    label={copy.previous}
                    variant="secondary"
                    disabled={locked}
                    disabledReason={navReason}
                    onPress={() => navigate(trail, cursors.slice(0, -1))}
                  />
                ) : null}
                {page.hasMore && page.items.length > 0 ? (
                  <Button
                    label={copy.next}
                    variant="secondary"
                    disabled={locked}
                    disabledReason={navReason}
                    onPress={() => navigate(trail, [...cursors, page.items.at(-1)!.id])}
                  />
                ) : null}
              </ButtonRow>
            </Card>
          ) : null}

          {!page.canAdd && !page.canArrange ? <Body muted>{parentId === null && page.items.length === 0 ? copy.needsChapter : copy.chooseParent}</Body> : null}
        </>
      ) : null}

      {region && !effectivelyDenied && !needsLocationRestore ? (
        <GroupOfficersCard
          key={region.id}
          writer={writer}
          organizationId={organizationId}
          selfId={app.session?.user?.id ?? null}
          group={region}
          above={opened.slice(0, -1)}
          onDenied={accessEnded}
        />
      ) : null}
      {region && !effectivelyDenied && !needsLocationRestore ? (
        <GroupSettingsCard key={`${region.id}:settings`} writer={writer} organizationId={organizationId} group={region} reveal={settingsReveal} />
      ) : null}
      {page && currentParent?.level === 'inside' && !effectivelyDenied && !needsLocationRestore ? (
        <GroupPeopleCard key={currentParent.id} writer={writer} organizationId={organizationId} hat="admin" group={currentParent} />
      ) : null}

      {formVisible ? (
        <View {...formReveal.block}>
          <Card>
            <Heading level={2}>{page?.canArrange ? copy.addAbove : copy.add}</Heading>
            {!draft.shown ? (
              draft.checkFailed ? <SavedWorkCheckFailed /> : <Body muted>{copy.loadingWork}</Body>
            ) : (
              <>
                <View style={styles.fieldGroup}>
                  <Text style={[styles.label, { color: theme.foreground }]}>{copy.name}</Text>
                  <TextInput
                    {...formReveal.fieldFor('name')}
                    accessibilityLabel={copy.name}
                    accessibilityHint={copy.limits}
                    value={name}
                    editable={!locked && !otherParentPending}
                    keyboardAppearance={theme.appearance}
                    selectionColor={theme.primary}
                    onChangeText={(value) => updateDraft({ name: value })}
                    style={[styles.input, {
                      color: theme.foreground,
                      backgroundColor: theme.input,
                      borderColor: theme.border,
                    }]}
                  />
                  <LengthCounter value={trimGroupInput(name)} max={GROUP_NAME_MAX} codePoints />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={[styles.label, { color: theme.foreground }]}>{copy.kind}</Text>
                  <TextInput
                    {...formReveal.fieldFor('kind')}
                    accessibilityLabel={copy.kind}
                    accessibilityHint={copy.limits}
                    value={kind}
                    editable={!locked && !otherParentPending}
                    keyboardAppearance={theme.appearance}
                    selectionColor={theme.primary}
                    onChangeText={(value) => updateDraft({ kind: value })}
                    style={[styles.input, {
                      color: theme.foreground,
                      backgroundColor: theme.input,
                      borderColor: theme.border,
                    }]}
                  />
                  <LengthCounter value={trimGroupInput(kind)} max={GROUP_KIND_MAX} codePoints />
                </View>

                <Body muted>{copy.limits}</Body>
                {otherParentPending ? <Notice>{copy.pendingCheck}</Notice> : null}
                {uncertain ? <Notice>{copy.save.error}</Notice> : null}
                {saveMessage ? <Notice>{saveMessage}</Notice> : null}
                {savedNotice ? <Body accessibilityRole="alert">{savedNotice}</Body> : null}

                <ActionsWithDock
                  reveal={formReveal}
                  notice={dockNotices}
                  style={styles.actions}
                >
                  <Button
                    label={uncertain ? copy.retrySave : copy.add}
                    busy={sending}
                    disabled={!canSubmit}
                    disabledReason={submitDisabledReason}
                    onPress={() => { void save(); }}
                  />
                  {uncertain || (otherParentPending && draft.pending === 'uncertain') ? (
                    <Button
                      label={copy.discard}
                      variant="destructive"
                      disabled={sending || draft.pending === 'sending'}
                      disabledReason={sending || draft.pending === 'sending' ? copy.saving : undefined}
                      onPress={discardDraft}
                    />
                  ) : null}
                </ActionsWithDock>
              </>
            )}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  breadcrumbRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  label: {
    ...typeface.control,
    fontSize: 15,
  },
  input: {
    minHeight: minimumTouchTarget,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 16,
  },
  actions: {
    gap: spacing.sm,
  },
});
