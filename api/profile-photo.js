import sharp from "sharp";
import { resolveSupabaseBackend } from "./_lib/backend.js";
import {
  authenticateCaller, bearerToken, json, methodGuard, requireEnv, supabaseRpc, validateMutationOrigin,
} from "./_lib/http.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 1024 * 1024;
const SIDE = 256;
const PIXELS = SIDE * SIDE * 3;
const ACTIONS = new Set(["read", "save", "remove", "skip"]);

// The only stored representation is a fixed-size sRGB raster. Neither a
// client-supplied container nor EXIF, location or other file metadata survives.
async function decodeCrop(image) {
  if (image.length > 4 * Math.ceil(MAX_BYTES / 3)) return "too-large";
  const bytes = Buffer.from(image, "base64");
  if (bytes.length > MAX_BYTES) return "too-large";
  if (!bytes.length || bytes.toString("base64") !== image || bytes[0] !== 0xff || bytes[1] !== 0xd8) return "invalid-image";
  try {
    const source = sharp(bytes, { limitInputPixels: 4096 ** 2, failOn: "warning" });
    const { format, width, height } = await source.metadata();
    if (format !== "jpeg" || !width || width !== height) return "invalid-image";
    const pixels = await source.rotate().resize(SIDE, SIDE).removeAlpha().toColourspace("srgb").raw().toBuffer();
    return pixels.length === PIXELS ? pixels : "invalid-image";
  } catch {
    return "invalid-image";
  }
}

async function render(pixels) {
  if (pixels === null) return null;
  if (typeof pixels !== "string") throw new Error("Unexpected photo response");
  const data = Buffer.from(pixels, "base64");
  if (data.length !== PIXELS) throw new Error("Unexpected photo size");
  const jpeg = await sharp(data, { raw: { width: SIDE, height: SIDE, channels: 3 } }).jpeg({ quality: 86 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

function parseBody(body) {
  if (typeof body !== "string") return body;
  try { return JSON.parse(body); } catch { // swallow-ok: malformed JSON fails validation with invalid-request before any photo access
    return null;
  }
}

export default async function handler(request, response) {
  if (!validateMutationOrigin(request)) return json(response, 403, { ok: false, code: "scope", error: "scope" });
  const reject = (status, code) => json(response, status, { ok: false, code, error: code });
  if (methodGuard(request, ["POST"], () => reject(405, "invalid-request"))) return;
  const backend = resolveSupabaseBackend(request);
  if (requireEnv([backend.url, backend.publishableKey], () => reject(503, "unavailable"))) return;
  const token = bearerToken(request);
  if (!token) return reject(401, "unauthenticated");
  const { action, chapterId, viewerId, userId, conversationId, image } = parseBody(request.body) ?? {};
  if (!ACTIONS.has(action) || typeof chapterId !== "string" || !chapterId.trim() || chapterId.length > 128
      || typeof viewerId !== "string" || !UUID.test(viewerId)
      || (userId != null && (typeof userId !== "string" || !UUID.test(userId)))
      || (conversationId != null && (typeof conversationId !== "string" || !UUID.test(conversationId) || userId != null))
      || (action === "save" ? typeof image !== "string" : image != null)) return reject(400, "invalid-request");
  if (action !== "read" && (conversationId || (userId && userId !== viewerId))) return reject(403, "scope");

  try {
    const caller = await authenticateCaller(backend.url, backend.publishableKey, token);
    if (caller.outcome === "unavailable") return reject(503, "unavailable");
    if (caller.outcome !== "resolved" || !caller.user?.id) return reject(401, "unauthenticated");
    if (caller.user.id !== viewerId) return reject(403, "scope");
    const crop = action === "save" ? await decodeCrop(image) : null;
    if (typeof crop === "string") return reject(crop === "too-large" ? 413 : 400, crop);

    const scope = { p_chapter_id: chapterId, p_viewer_id: viewerId };
    const read = action === "read";
    const result = await supabaseRpc(backend.url, backend.publishableKey, token,
      read ? "chapter_profile_photo" : "set_chapter_profile_photo",
      read ? { ...scope, p_user_id: userId ?? null, p_conversation_id: conversationId ?? null }
        // PostgreSQL parses bytea before the setter can acquire any locks.
        : { ...scope, p_action: action, p_pixels: crop ? "\\x" + crop.toString("hex") : null },
      { knownRefusal: { code: "42501", message: "demo photo unavailable" } });
    if (typeof result?.skipped !== "boolean") return reject(503, "unavailable");
    return json(response, 200, { ok: true, photo: await render(result.pixels), skipped: result.skipped });
  } catch (error) {
    if (error?.knownRefusal) return reject(403, "demo");
    if (error?.code === "42501") return reject(403, "scope");
    if (error?.status === 401) return reject(401, "unauthenticated");
    return reject(503, "unavailable");
  }
}
