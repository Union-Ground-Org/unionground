import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { sessionIDFromAccessToken } from "../../lib/exactSessionStorage.js";

async function visitSession(client) {
  const visit = client.feedbackVisit;
  if (!visit?.lineage || !visit.userId || !visit.current()) return null;
  const session = await withLoadDeadline(async () => {
    if (client.session) return client.session();
    const result = await client.auth.getSession();
    return result.error ? null : result.data?.session;
  });
  return visit.current() && session?.user?.id === visit.userId
    && sessionIDFromAccessToken(session.access_token) === visit.lineage ? session : null;
}

// The gateway verifies its own deployment for every operation. It dispatches
// only under this captured session, never under a service-role identity.
// A timeout after dispatch is deliberately thrown, not a definite refusal.
// onDispatch runs once, after every check, immediately before the request.
export async function postFeedback(client, action, args, files, origin = "", isCurrent = () => true, onDispatch = () => {}) {
  const stamp = JSON.parse(files.stampText);
  const session = await visitSession(client);
  if (!session || !stamp?.release || !client.feedbackVisit.current() || !isCurrent()) {
    return { error: { code: "42501", message: "feedback unavailable", details: null, hint: null }, status: 403 };
  }
  onDispatch();
  const response = await fetch(`${origin}/api/app-feedback`, {
    method: "POST", cache: "no-store", credentials: "omit", redirect: "error",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action, args, release: stamp.release.migrationId, content: stamp.release.contentSha256 }),
  });
  const answer = await response.json();
  // A POST might already have committed. Never call this a definite
  // refusal or publish the previous visit's rows to a replacement login.
  if (!isCurrent() || !await visitSession(client) || !client.feedbackVisit.current() || !isCurrent()) {
    throw new Error("Feedback visit changed");
  }
  if (response.ok) return { data: answer, status: response.status };
  if (response.status >= 500 || !answer?.error?.code) throw new Error("Feedback response unavailable");
  return { error: answer.error, status: response.status };
}
