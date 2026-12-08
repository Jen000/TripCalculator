// Receipt photos straight off a phone are often 4–12 MB. Shrinking them to a
// 2000px long edge keeps the text sharp enough to read while staying well
// under the API's upload limits.
const MAX_EDGE = 2000;
const JPEG_QUALITY = 0.85;

function loadWithImgElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode failed")); };
    img.src = url;
  });
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  try {
    // Respects the photo's EXIF rotation.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    const img = await loadWithImgElement(file);
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  }
}

/** Resizes and re-encodes an image file as JPEG; resolves to base64 (no data: prefix). */
export async function prepareReceiptImage(file: File): Promise<string> {
  let decoded;
  try {
    decoded = await decode(file);
  } catch {
    throw new Error("Couldn't open that image. Try a JPEG or PNG photo.");
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(decoded.width, decoded.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(decoded.width * scale));
  canvas.height = Math.max(1, Math.round(decoded.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't process that image.");
  ctx.fillStyle = "#fff"; // transparent PNGs would otherwise turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
  if ("close" in decoded.source && typeof decoded.source.close === "function") decoded.source.close();

  const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}
