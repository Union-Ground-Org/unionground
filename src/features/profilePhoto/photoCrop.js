export const PHOTO_LIMIT_MB = 10;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const PHOTO_EDGE = 512;
export const INITIAL_CROP = { zoom: 100, x: 50, y: 50 };

export async function openPhoto(file) {
  if (!PHOTO_TYPES.includes(file.type) || !file.size) throw new Error("invalid-image");
  if (file.size > PHOTO_LIMIT_MB * 1024 * 1024) throw new Error("file-size");
  const url = URL.createObjectURL(file);
  let timer;
  try {
    const image = new Image();
    image.src = url;
    await Promise.race([
      image.decode(),
      new Promise((_, reject) => { timer = setTimeout(reject, 15000); }),
    ]);
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();
    return image;
  } catch {
    throw new Error("invalid-image");
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
}

// Preview and upload use the same canvas pixels. No original file, file
// name, or embedded camera and location metadata leaves the browser.
export function drawCrop(canvas, image, { zoom, x, y }) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.min(width, height) * 100 / zoom;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, PHOTO_EDGE, PHOTO_EDGE);
  ctx.drawImage(image, (width - side) * x / 100, (height - side) * y / 100, side, side,
    0, 0, PHOTO_EDGE, PHOTO_EDGE);
}

export function encodePhoto(canvas) {
  const data = canvas.toDataURL("image/jpeg", 0.86);
  if (!data.startsWith("data:image/jpeg;base64,")) throw new Error("invalid-image");
  return data.slice(data.indexOf(",") + 1);
}
