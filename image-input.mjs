const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 1_500_000;

export function validateReferenceImages(images) {
  if (images === undefined) return [];
  if (!Array.isArray(images) || images.length > 3) return null;

  const validated = [];
  for (const image of images) {
    if (!allowedMimeTypes.has(image?.mimeType) || typeof image?.data !== 'string' || !image.data.length) return null;
    if (image.data.length > Math.ceil(maxImageBytes * 4 / 3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) return null;
    if (Buffer.from(image.data, 'base64').length > maxImageBytes) return null;
    validated.push({ mimeType: image.mimeType, data: image.data });
  }
  return validated;
}