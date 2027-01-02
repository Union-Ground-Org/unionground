import type { ChapterVerificationFailure } from '../services/chapterVerification';
import type { MobileChapterOffice, MobileChapterRole, MobileConnectionOutcome } from './chapterAdministration';
import { PRACTICE_ONLY } from './demoPracticeAnswer';
import { directoryRoleText } from './directoryRoleCopy';
import { nativeChapterText, type NativeLanguage } from './nativeUiCopy';

type MembershipCopy = {
  title: string;
  subtitle: string;
  loadingTitle: string;
  loadingBody: string;
  noChaptersTitle: string;
  noChaptersBody: string;
  scopeError: string;
  retryScope: string;
  deniedTitle: string;
  deniedBody: string;
  previewBody: string;
  searchLabel: string;
  searchPlaceholder: string;
  search: string;
  searching: string;
  searchError: string;
  searchTooShort: string;
  staleDirectory: string;
  refreshFailed: string;
  refresh: string;
  resultsFor(query: string): string;
  membersTruncated: string;
  loadMore: string;
  loadingMore: string;
  directoryLimit: string;
  chapterScopeBoundary: string;
  memberLabel: string;
  membersEmpty: string;
  chapterLabel: string;
  chaptersEmpty: string;
  memberContext(chapter: string, roles: string): string;
  noHomeChapter: string;
  noRoles: string;
  grantMembership: string;
  revokeMembership: string;
  chooseMemberFirst: string;
  alreadyMember: (name: string, chapter: string) => string;
  confirmRevokeTitle(name: string): string;
  confirmRevokeBody: string;
  confirmRevoke: string;
  cancel: string;
  working: string;
  membershipGranted(name: string): string;
  membershipRevoked(name: string): string;
  membershipError: string;
  membershipUnconfirmed(name: string): string;
  roleLabel: string;
  unitLabel: string;
  unitHelp: string;
  unitReplaces: string;
  unitsLoading: string;
  unitsUnavailable: string;
  noUnits: string;
  reloadUnits: string;
  legacyCoverage: string;
  roleBoundary: string;
  roleNames: Record<MobileChapterRole, string>;
  unscopedVpLabel: string;
  grantRole: string;
  revokeRole: string;
  roleGranted(name: string): string;
  roleRevoked(name: string): string;
  roleError: string;
  roleUnconfirmed(name: string): string;
  // Audit MOB-ADMIN-08: a role change states its scope and effect, then confirms.
  confirmRoleTitle(name: string, role: string, granting: boolean): string;
  confirmRoleBody(role: string, granting: boolean): string;
};

type VerificationCopy = {
  connectionTitle: string;
  connectionBody: string;
  noteLabel: string;
  notePlaceholder: string;
  mark: Record<MobileConnectionOutcome, string>;
  verifying: string;
  connectionVerified: string;
  failure: Record<ChapterVerificationFailure, string>;
};

export const firstChapterSetupCopy = {
  en: {
    title: 'This organization has no campaigns yet',
    directions: 'On the website, open Organization & campaigns under Admin and choose Add campaign.',
  },
  es: {
    title: 'Esta organización todavía no tiene campañas',
    directions: 'En el sitio web, abre Organización y campañas en Admin y elige Añadir campaña.',
  },
} satisfies Record<NativeLanguage, { title: string; directions: string }>;

export const chapterMembershipCopy: Record<'en' | 'es', MembershipCopy> = {
  en: {
    title: 'Campaign memberships',
    subtitle: 'Hold one person in more than one campaign. Every change here is one audited action against the campaign you name.',
    loadingTitle: 'Checking your Admin scope',
    loadingBody: 'Reading the campaigns you are authorized to administer before showing any control.',
    noChaptersTitle: firstChapterSetupCopy.en.title,
    noChaptersBody: `${firstChapterSetupCopy.en.directions} Then reopen this screen to manage memberships.`,
    scopeError: 'Your Admin scope could not be confirmed through this campaign.',
    retryScope: 'Try again',
    deniedTitle: 'Campaign memberships opens under Admin',
    deniedBody: 'Membership changes belong to a campaign Admin in their own campaign, or to an organization Admin anywhere in the organization.',
    previewBody: 'Campaign memberships open on an authorized session. This version doesn\'t include a worker directory.',
    searchLabel: 'Find a worker by name',
    searchPlaceholder: 'Worker name',
    search: 'Search workers',
    searching: 'Searching…',
    searchError: 'The worker directory could not be searched through your current authorization.',
    searchTooShort: 'Type at least two characters, or search with an empty field for the first page.',
    staleDirectory: 'The change was recorded, but this list could not be re-read. Search again to see the current memberships.',
    refreshFailed: 'This list could not be re-read. Search again to see the current memberships before acting.',
    refresh: 'Refresh',
    resultsFor: (query) => (query ? `Results for “${query}”. Press Search to look up the name you are typing.` : 'Results for the first page. Press Search to look up the name you are typing.'),
    membersTruncated: 'More workers match than this page holds. Load the next page, or type more of the name.',
    loadMore: 'Load more workers',
    loadingMore: 'Loading more…',
    directoryLimit: 'That is as far as this list goes in one search. Type more of the name to reach the person you mean.',
    chapterScopeBoundary: 'Your scope is one campaign, so this directory lists the people already in it. Adding someone from another campaign is an organization Admin’s action.',
    memberLabel: 'Worker',
    membersEmpty: 'No worker matched that search.',
    chapterLabel: 'Campaign',
    chaptersEmpty: 'No campaign is inside your Admin scope.',
    memberContext: (chapter, roles) => `Home campaign ${chapter} · roles ${roles}`,
    noHomeChapter: 'not recorded',
    noRoles: 'none',
    grantMembership: 'Grant membership',
    revokeMembership: 'Revoke membership',
    chooseMemberFirst: 'Choose a worker above and a campaign to grant or revoke a membership.',
    // The website's words (admin.chapterLifecycle.disabled.alreadyMember).
    alreadyMember: (name, chapter) => `Grant membership is off: ${name} is already a worker of ${chapter}.`,
    confirmRoleTitle: (name, role, granting) => granting ? `Grant ${role} to ${name}?` : `Remove ${role} from ${name}?`,
    confirmRoleBody: (role, granting) => granting
      ? `They get the ${role} role in this campaign as soon as you confirm. Their other campaigns are untouched. You can remove it here.`
      : `They lose the ${role} role in this campaign as soon as you confirm. Their other campaigns are untouched.`,
    confirmRevokeTitle: (name) => `Revoke ${name} from this campaign?`,
    confirmRevokeBody: 'Their campaign roles here end with the membership. Their other campaigns are untouched.',
    confirmRevoke: 'Revoke membership',
    cancel: 'Cancel',
    working: 'Working…',
    membershipGranted: (name) => `Membership granted for ${name}. The audit log names you as the actor.`,
    membershipRevoked: (name) => `Membership revoked for ${name}. The audit log names you as the actor.`,
    membershipError: 'That membership change was refused. Confirm your Admin scope over this campaign.',
    membershipUnconfirmed: (name) => `The membership change for ${name} was not confirmed. It may or may not have been recorded. Check the current memberships above before acting again.`,
    roleLabel: 'Campaign role',
    unitLabel: 'Committee unit',
    // #12816 (ios-admin-241): the line over the picker only asks for a unit; the
    // warning shows under the kept whole-campaign coverage, the one case it is about.
    unitHelp: 'Choose the unit this committee member covers.',
    unitReplaces: 'Saving a unit permanently replaces this whole-campaign coverage.',
    unitsLoading: 'Checking campaign units…',
    unitsUnavailable: 'Campaign units or current Committee coverage could not be confirmed.',
    noUnits: 'No units are available in this campaign.',
    reloadUnits: 'Reload campaign units',
    legacyCoverage: 'All units, kept from before units were required',
    roleBoundary: 'A role applies only inside the campaign named above, and only while the membership is active. Campaign chair access covers every unit, campaign-wide notices and campaign settings; a display title grants no access.',
    roleNames: {
      steward: 'Committee',
      coordinator: 'Campaign lead',
      advisor: 'Advisor',
      admin: 'Admin',
      vp: 'Campaign chair',
    },
    unscopedVpLabel: 'Campaign chair',
    grantRole: 'Grant role',
    revokeRole: 'Remove role',
    roleGranted: (name) => `Role granted to ${name} in this campaign.`,
    roleRevoked: (name) => `Role removed from ${name} in this campaign.`,
    roleError: 'That role change was refused. The worker needs an active membership in this campaign first.',
    roleUnconfirmed: (name) => `The role change for ${name} was not confirmed. It may or may not have been recorded. Check the current roles above before acting again.`,
  },
  es: {
    title: 'Afiliaciones a campañas',
    subtitle: 'Una persona puede pertenecer a más de una campaña. Cada cambio aquí es una acción auditada sobre la campaña que nombras.',
    loadingTitle: 'Verificando tu alcance de administración',
    loadingBody: 'Leyendo las campañas que puedes administrar antes de mostrar cualquier control.',
    noChaptersTitle: firstChapterSetupCopy.es.title,
    noChaptersBody: `${firstChapterSetupCopy.es.directions} Después, vuelve a abrir esta pantalla para administrar las membresías.`,
    scopeError: 'No se pudo confirmar tu alcance de administración en esta campaña.',
    retryScope: 'Reintentar',
    deniedTitle: 'Afiliaciones a campañas se abre como Administrador/a',
    deniedBody: 'Los cambios de membresía corresponden a quien sea Administrador/a de la campaña dentro de su propia campaña, o a quien sea Administrador/a de la organización en toda la organización.',
    previewBody: 'Las membresías de campaña se abren en una sesión autorizada. Esta vista previa no tiene directorio de trabajadores y aquí no se inventa ninguno.',
    searchLabel: 'Buscar a un trabajador por nombre',
    searchPlaceholder: 'Nombre del trabajador',
    search: 'Buscar trabajadores',
    searching: 'Buscando…',
    searchError: 'No se pudo buscar en el directorio con tu autorización actual.',
    searchTooShort: 'Escribe al menos dos caracteres, o busca con el campo vacío para ver la primera página.',
    staleDirectory: 'El cambio quedó registrado, pero no se pudo volver a leer esta lista. Busca de nuevo para ver las membresías actuales.',
    refreshFailed: 'No se pudo volver a leer esta lista. Busca de nuevo para ver las membresías actuales antes de actuar.',
    refresh: 'Actualizar',
    resultsFor: (query) => (query ? `Resultados para “${query}”. Pulsa Buscar para buscar el nombre que estás escribiendo.` : 'Resultados de la primera página. Pulsa Buscar para buscar el nombre que estás escribiendo.'),
    membersTruncated: 'Hay más trabajadores que coinciden de los que caben en esta página. Carga la página siguiente o escribe más del nombre.',
    loadMore: 'Cargar más trabajadores',
    loadingMore: 'Cargando más…',
    directoryLimit: 'Hasta aquí llega esta lista en una sola búsqueda. Escribe más del nombre para llegar a la persona que buscas.',
    chapterScopeBoundary: 'Tu alcance es una sola campaña, por eso este directorio muestra a las personas que ya están en ella. Agregar a alguien de otra campaña corresponde a quien sea Administrador/a de la organización.',
    memberLabel: 'Trabajador',
    membersEmpty: 'Ningún trabajador coincide con esa búsqueda.',
    chapterLabel: 'Campaña',
    chaptersEmpty: 'Ninguna campaña está dentro de tu alcance de administración.',
    memberContext: (chapter, roles) => `Campaña base ${chapter} · funciones ${roles}`,
    noHomeChapter: 'sin registrar',
    noRoles: 'ninguna',
    grantMembership: 'Otorgar membresía',
    revokeMembership: 'Revocar membresía',
    chooseMemberFirst: 'Elige un trabajador arriba y una campaña para otorgar o revocar una membresía.',
    alreadyMember: (name, chapter) => `Otorgar membresía no está disponible: ${name} ya es trabajador de ${chapter}.`,
    confirmRoleTitle: (name, role, granting) => granting ? `¿Otorgar ${role} a ${name}?` : `¿Quitar ${role} a ${name}?`,
    confirmRoleBody: (role, granting) => granting
      ? `Obtiene la función ${role} en esta campaña en cuanto confirmes. Sus otras campañas no cambian. Puedes quitarla aquí.`
      : `Pierde la función ${role} en esta campaña en cuanto confirmes. Sus otras campañas no cambian.`,
    confirmRevokeTitle: (name) => `¿Revocar a ${name} de esta campaña?`,
    confirmRevokeBody: 'Sus funciones en esta campaña terminan junto con la membresía. Sus otras campañas no cambian.',
    confirmRevoke: 'Revocar membresía',
    cancel: 'Cancelar',
    working: 'Procesando…',
    membershipGranted: (name) => `Membresía otorgada a ${name}. El registro de auditoría te nombra a ti.`,
    membershipRevoked: (name) => `Membresía revocada a ${name}. El registro de auditoría te nombra a ti.`,
    membershipError: 'Se rechazó ese cambio de membresía. Confirma tu alcance de administración sobre esta campaña.',
    membershipUnconfirmed: (name) => `No se confirmó el cambio de membresía de ${name}. Puede o no haber quedado registrado. Revisa las membresías actuales arriba antes de actuar de nuevo.`,
    roleLabel: 'Función en la campaña',
    unitLabel: 'Unidad de miembro del comité',
    unitHelp: 'Elige la unidad que cubre como miembro del comité.',
    unitReplaces: 'Guardar una unidad reemplaza de forma permanente este acceso a toda la campaña.',
    unitsLoading: 'Comprobando las unidades de la campaña…',
    unitsUnavailable: 'No se pudieron confirmar las unidades o el acceso actual como miembro del comité.',
    noUnits: 'No hay unidades disponibles en esta campaña.',
    reloadUnits: 'Volver a cargar las unidades',
    legacyCoverage: 'Todas las unidades, conservado desde antes de que se exigieran unidades',
    roleBoundary: 'Una función aplica solo dentro de la campaña nombrada arriba y solo mientras la membresía esté activa.',
    roleNames: {
      steward: 'Comité',
      coordinator: 'Líder de campaña',
      advisor: 'Asesor/a',
      admin: 'Administrador/a',
      vp: 'Presidencia de campaña',
    },
    unscopedVpLabel: 'Presidencia de campaña',
    grantRole: 'Otorgar función',
    revokeRole: 'Quitar función',
    roleGranted: (name) => `Función otorgada a ${name} en esta campaña.`,
    roleRevoked: (name) => `Función retirada a ${name} en esta campaña.`,
    roleError: 'Se rechazó ese cambio de función. El trabajador necesita primero una membresía activa en esta campaña.',
    roleUnconfirmed: (name) => `No se confirmó el cambio de función de ${name}. Puede o no haber quedado registrado. Revisa las funciones actuales arriba antes de actuar de nuevo.`,
  },
};

export function chapterMembershipCopyFor(language: NativeLanguage, chapterTerm: string | undefined): MembershipCopy {
  const copy = chapterMembershipCopy[language];
  if (language !== 'en' || !chapterTerm) return copy;
  const chapterText = (text: string) => nativeChapterText(text, chapterTerm, language);
  const roleText = (text: string) => chapterText(text.replace('Their other campaigns are untouched.', 'Their memberships elsewhere stay the same.'));
  // Change app copy before inserting names, which may contain the word chapter.
  return {
    ...copy,
    title: chapterText(copy.title),
    subtitle: chapterText(copy.subtitle),
    loadingBody: 'Checking where you can administer memberships before showing any controls.',
    noChaptersTitle: chapterText(copy.noChaptersTitle),
    scopeError: chapterText(copy.scopeError),
    deniedTitle: chapterText(copy.deniedTitle),
    deniedBody: chapterText(copy.deniedBody),
    chapterScopeBoundary: chapterText(copy.chapterScopeBoundary),
    chapterLabel: chapterText(copy.chapterLabel),
    chaptersEmpty: chapterText(copy.chaptersEmpty),
    memberContext: (chapter, roles) => chapterText(copy.memberContext('{chapterName}', '{roles}'))
      .replace(/\{chapterName\}|\{roles\}/g, (value) => value === '{chapterName}' ? chapter : roles),
    confirmRoleBody: (role, granting) => roleText(copy.confirmRoleBody('{role}', granting)).replace('{role}', () => role),
    confirmRevokeTitle: (name) => chapterText(copy.confirmRevokeTitle('{name}')).replace('{name}', () => name),
    confirmRevokeBody: roleText(copy.confirmRevokeBody),
    membershipError: chapterText(copy.membershipError),
    roleLabel: chapterText(copy.roleLabel),
    unitHelp: chapterText(copy.unitHelp),
    unitReplaces: chapterText(copy.unitReplaces),
    unitsLoading: chapterText(copy.unitsLoading),
    unitsUnavailable: chapterText(copy.unitsUnavailable),
    noUnits: chapterText(copy.noUnits),
    reloadUnits: chapterText(copy.reloadUnits),
    roleBoundary: chapterText(copy.roleBoundary),
    roleNames: { ...copy.roleNames, vp: chapterText(copy.roleNames.vp) },
    roleGranted: (name) => chapterText(copy.roleGranted('{name}')).replace('{name}', () => name),
    roleRevoked: (name) => chapterText(copy.roleRevoked('{name}')).replace('{name}', () => name),
    roleError: chapterText(copy.roleError),
  };
}

// Each role's one name (standards 2.3, role names, record
// #14646 area 1); the catalogue gives the Spanish. A role this list does not
// know keeps its own word, capitalized.
const ROLE_NAMES: Readonly<Record<string, string>> = {
  member: 'Worker',
  steward: 'Committee',
  coordinator: 'Campaign lead',
  advisor: 'Advisor',
  admin: 'Admin',
  vp: 'Campaign chair',
};

export function chapterMembershipRoleLabels(entry: {
  roles: readonly string[];
  chapterRoles?: readonly string[];
  organizationRoles?: readonly string[];
}): string[] {
  // One name per role (standards 2.3): a chapter or organization vp grant is
  // President either way, named once.
  return [...new Set(entry.roles.map((role) => ROLE_NAMES[role] ?? role.charAt(0).toUpperCase() + role.slice(1)))];
}

// A chapter office (Secretary, Records only, Treasurer) opens no phone desk, so
// it is no staff role here, and its holder still is not just "Member".
export function chapterOfficeLabels(entry: { offices?: readonly MobileChapterOffice[] }, language: NativeLanguage): string[] {
  const t = directoryRoleText(language);
  return (entry.offices ?? []).map((office) => t(office));
}

export const chapterVerificationCopy: Record<'en' | 'es', VerificationCopy> = {
  en: {
    connectionTitle: 'Confirm connection status',
    connectionBody: 'Check whether the connection works, then record its status. Keep sign-in details out of the public note.',
    noteLabel: 'Public note (optional)',
    notePlaceholder: 'What workers will read',
    mark: { active: 'Mark active', error: 'Flag a problem', disabled: 'Mark as turned off' },
    verifying: 'Recording…',
    connectionVerified: 'Connection status saved with your name.',
    failure: {
      'session-expired': 'Your session expired before the decision was recorded. Sign in again.',
      'not-permitted': 'Only an organization Admin who manages this campaign can record its connection status.',
      'practice-only': PRACTICE_ONLY,
      'request-changed': 'The request changed before your decision was recorded. Refresh and read it again.',
      'outcome-unconfirmed': 'We could not confirm your decision. It may or may not have been recorded. Re-read the request before trying again.',
    },
  },
  es: {
    connectionTitle: 'Confirmar el estado de la conexión',
    connectionBody: 'Comprueba si la conexión funciona y registra su estado. No incluyas datos de acceso en la nota pública.',
    noteLabel: 'Nota pública (opcional)',
    notePlaceholder: 'Lo que leerán los trabajadores',
    mark: { active: 'Marcar como activa', error: 'Indicar un problema', disabled: 'Marcar como desactivada' },
    verifying: 'Registrando…',
    connectionVerified: 'Se guardó el estado de la conexión con tu nombre.',
    failure: {
      'session-expired': 'Tu sesión expiró antes de registrar la decisión. Inicia sesión de nuevo.',
      'not-permitted': 'Solo quien sea Administrador/a de la organización a cargo de esta campaña puede registrar el estado de la conexión.',
      'practice-only': 'Solo para practicar. La demostración no guardó esto.',
      'request-changed': 'La solicitud cambió antes de que se registrara tu decisión. Actualiza y léela otra vez.',
      'outcome-unconfirmed': 'No pudimos confirmar tu decisión. Puede o no haber quedado registrada. Vuelve a leer la solicitud antes de volver a intentarlo.',
    },
  },
};
