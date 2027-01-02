import { isUnansweredWrite } from "./outbox.js";
import { isStepUpRequired, STEP_UP_ERROR } from "./sessionRestriction.js";

const REFUSAL_REASONS = new Map([[401, "signIn"], [404, "unavailable"]]);

function filingError(message, filingReason) {
  return Object.assign(new Error(message), { filingReason });
}

// A refused copy names its own cause; the route answers a restricted PIN
// session with `step-up-required`, which the shared step-up check reads.
async function filingRefusal(response) {
  if (response.status === 403) {
    const body = await response.json().catch(() => null); // swallow-ok: a 403 without a readable body is reported below as a plain refusal
    if (body?.error === STEP_UP_ERROR) return new Error(STEP_UP_ERROR);
  }
  return filingError(response.status === 404 ? "Filing copy unavailable." : "Could not download the filing copy.",
    REFUSAL_REASONS.get(response.status) ?? null);
}

// The words beside the download button for a copy that did not arrive.
export function filingFailureKey(error) {
  if (isStepUpRequired(error)) return "stepUp.notice";
  if (error?.filingReason === "signIn") return "forms.filing.downloadSignIn";
  if (error?.filingReason === "unavailable") return "forms.filing.downloadUnavailable";
  // No answer at all: a dropped connection, or this client's own deadline.
  if (error?.name === "AbortError" || isUnansweredWrite(error)) return "forms.filing.downloadNoAnswer";
  return "forms.filing.downloadError";
}

export async function downloadFormFiling(client, formId, lang = "en", fetcher = fetch) {
  const { data, error } = await client.auth.getSession();
  const token = data?.session?.access_token;
  // The renewal of an expired token got no answer: the connection, not the sign-in.
  if (isUnansweredWrite(error)) throw error;
  if (error || !token) throw filingError("Sign in to download a filing copy.", "signIn");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetcher(`/api/form-filing?formId=${encodeURIComponent(formId)}&lang=${lang === "es" ? "es" : "en"}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!response.ok) throw await filingRefusal(response);
    if (!String(response.headers.get("content-type") || "").toLowerCase().startsWith("application/pdf")) {
      throw new Error("The filing service did not return a valid PDF.");
    }
    const blob = await response.blob();
    return new File([blob], `union-base-filing-${formId}.pdf`, { type: "application/pdf" });
  } finally {
    clearTimeout(timeout);
  }
}

export function canShareFormFiling(file, nav = globalThis.navigator) {
  return Boolean(file && nav?.share && nav?.canShare?.({ files: [file] }));
}

export async function shareFormFiling(file, nav = globalThis.navigator) {
  if (!canShareFormFiling(file, nav)) return { status: "unsupported" };
  try {
    await nav.share({ files: [file], title: "Union Ground official filing copy" });
    return { status: "shared" };
  } catch (error) {
    if (error?.name === "AbortError") return { status: "cancelled" };
    throw error;
  }
}

export function triggerFormFilingDownload(file, doc = document, urls = URL) {
  const objectUrl = urls.createObjectURL(file);
  const anchor = doc.createElement("a");
  anchor.href = objectUrl;
  anchor.download = file.name;
  doc.body.append(anchor);
  anchor.click();
  anchor.remove();
  urls.revokeObjectURL(objectUrl);
}
