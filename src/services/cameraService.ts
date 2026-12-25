export interface CompressedImageResult {
  fileName: string;
  mimeType: 'image/jpeg';
  contentBase64: string;
  previewDataUrl: string;
  sizeBytes: number;
  originalSizeBytes: number;
  width: number;
  height: number;
}

const MAX_DIMENSION_PX = 1600;
const JPEG_QUALITY = 0.82;

export function isCameraApiSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function')
  );
}

export function stopCameraStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore stop errors
    }
  }
}

export function buildMobileDocumentId(): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          const v = c === 'x' ? r : (r & 0x3) | 0x8;
          return v.toString(16);
        });
  return `doc-mobile-${uuid}`;
}

export function estimateBase64Bytes(base64: string): number {
  const clean = base64.trim();
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

function fitDimensions(width: number, height: number, maxDim = MAX_DIMENSION_PX): { width: number; height: number } {
  if (width <= maxDim && height <= maxDim) return { width, height };
  const ratio = width >= height ? maxDim / width : maxDim / height;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

/**
 * Compresses an HTMLVideoElement frame into a crisp, storage-friendly JPEG suitable
 * for jobsite photos, receipts, and scanned documents.
 */
export function captureVideoFrameToJpeg(video: HTMLVideoElement, baseName = 'photo-terrain'): CompressedImageResult {
  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;
  const { width, height } = fitDimensions(srcW, srcH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Impossible d’initialiser le traitement d’image.');
  ctx.drawImage(video, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const sizeBytes = estimateBase64Bytes(base64);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return {
    fileName: `${baseName}-${stamp}.jpg`,
    mimeType: 'image/jpeg',
    contentBase64: base64,
    previewDataUrl: dataUrl,
    sizeBytes,
    originalSizeBytes: sizeBytes,
    width,
    height,
  };
}

/**
 * Compresses an image File picked from gallery/disk while preserving readability.
 */
export async function compressImageFile(file: File): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Sélectionnez une image valide (JPEG, PNG ou WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Impossible de lire l’image sélectionnée.'));
      el.src = objectUrl;
    });
    const { width, height } = fitDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Impossible de compresser l’image.');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const baseStem = (file.name.replace(/\.[^.]+$/, '') || 'photo').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
    return {
      fileName: `${baseStem}.jpg`,
      mimeType: 'image/jpeg',
      contentBase64: base64,
      previewDataUrl: dataUrl,
      sizeBytes: estimateBase64Bytes(base64),
      originalSizeBytes: file.size,
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function compressedImageToFile(result: CompressedImageResult): File {
  const binary = atob(result.contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], result.fileName, { type: result.mimeType });
}
