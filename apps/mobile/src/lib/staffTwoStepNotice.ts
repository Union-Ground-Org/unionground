import { mobileConfig } from './config';
import { isApprovedBackend, UNIONGROUND_UNPROVISIONED_PORTAL_ORIGIN, type MobileConfig } from './configPolicy';

// REQ-UG-NATIVE-AUTHENTICATOR-SETUP-20261018: a staff member whose
// organization requires two-step sign-in for staff, and who has no second
// factor yet, has every staff role paused by the server. Home says why and
// points to the one place two-step can be set up today: the website.
export const STAFF_TWO_STEP_NOTICE_TITLE = 'Your staff tools are paused';

export const TWO_STEP_ACCOUNT_PROTECTION = 'Two-step sign-in adds a code from an authenticator app to protect your account if someone learns your password.';

const STAFF_TWO_STEP_BODY = 'Your organization requires a code from an authenticator app at sign-in to protect staff tools if someone learns your password.';
const TWO_STEP_ACTION = 'Set up two-step sign-in on the Union Ground website';
const TWO_STEP_OPEN_FAILED = 'Union Ground could not open the page. In a browser, go to Settings > Security on the Union Ground website.';

type StaffTwoStepSettings = {
  url: string;
  body: typeof STAFF_TWO_STEP_BODY;
  action: typeof TWO_STEP_ACTION;
  openFailed: typeof TWO_STEP_OPEN_FAILED;
};

const SECURITY_PATH = '/m/settings/security';

// Staff security settings live on the web host paired with the build's
// approved backend (configPolicy's trusted pairs; the manifest cannot move
// it). A build with no approved backend names the unprovisioned placeholder.
export function staffTwoStepSettings(
  config: Pick<MobileConfig, 'backendConfigured' | 'supabaseUrl' | 'portalBaseUrl'> = mobileConfig,
): StaffTwoStepSettings {
  const origin = isApprovedBackend(config) ? config.portalBaseUrl : UNIONGROUND_UNPROVISIONED_PORTAL_ORIGIN;
  return {
    url: `${origin}${SECURITY_PATH}`,
    body: STAFF_TWO_STEP_BODY,
    action: TWO_STEP_ACTION,
    openFailed: TWO_STEP_OPEN_FAILED,
  };
}

// The server decides; the app only reads its answer. Anything that is not an
// explicit blocked-and-holds-a-staff-role answer shows nothing.
export function staffTwoStepPaused(standing: unknown): boolean {
  if (!standing || typeof standing !== 'object' || Array.isArray(standing)) return false;
  const row = standing as Record<string, unknown>;
  return row.blocked === true && row.holdsStaffRole === true;
}
