export const maxImageBytes = 5 * 1024 * 1024;
export const imageTypes = ['image/jpeg', 'image/png'];

export function isUploadImage(file: File) {
  return (
    imageTypes.includes(file.type) &&
    file.size > 0 &&
    file.size <= maxImageBytes
  );
}

// Match the backend image decoder bounds.
export function exceedsUploadImageDimensions(image: HTMLImageElement) {
  const { naturalWidth: width, naturalHeight: height } = image;
  return Math.max(width, height) > 8192 || width * height > 16_000_000;
}

export async function resizeUploadImage(
  image: HTMLImageElement,
  file: File,
  maxEdge: number,
) {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return null;

  try {
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, file.type, 0.9),
    );
    if (
      !blob ||
      blob.type !== file.type ||
      !blob.size ||
      blob.size > maxImageBytes
    )
      return null;
    return new File([blob], file.name, { type: blob.type });
  } catch {
    return null;
  }
}
