/**
 * Browser helpers for photo evidence: validation, compression and an upload
 * that reports real progress (XHR). Used by the new-order form and by the
 * delivery panel.
 */
import { ApiError } from '@/lib/api-client';

export const ACCEPTED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const ACCEPTED_IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp'];
/** Largest original file the browser will try to compress. */
export const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024;
/** Largest file the server accepts after compression. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

/** Returns an Uzbek error message, or `null` when the file can be used. */
export function validateImageFile(file: File): string | null {
  const type = file.type.toLowerCase();
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  if (!ACCEPTED_IMAGE_MIME.includes(type) && !ACCEPTED_IMAGE_EXT.includes(ext)) {
    return 'Faqat JPG, JPEG, PNG yoki WEBP formatdagi rasmni yuklash mumkin';
  }
  if (file.size === 0) return 'Fayl bo‘sh';
  if (file.size > MAX_RAW_IMAGE_BYTES) return 'Rasm hajmi 25 MB dan oshmasligi kerak';
  return null;
}

/** Downscales an image to at most 1600 px and re-encodes it as JPEG. */
export async function compressImage(file: File): Promise<{ blob: Blob; mimeType: string }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Rasmni ochib bo‘lmadi — fayl buzilgan yoki format qo‘llab-quvvatlanmaydi');
  }
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Rasmni qayta ishlab bo‘lmadi');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Rasmni siqib bo‘lmadi');
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error('Siqilgandan keyin ham rasm 5 MB dan oshdi');
  return { blob, mimeType: 'image/jpeg' };
}

export function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Faylni o‘qib bo‘lmadi'));
    reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  });
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** `yuklangan-2026-12-03.jpg` — a safe file name for the stored evidence. */
export function evidenceFilename(file: File, prefix = 'yuklangan'): string {
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || prefix}.jpg`;
}

/** When the picture was taken (camera capture or the file's own timestamp). */
export function takenAtOf(file: File): string {
  const ms = file.lastModified;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : new Date().toISOString();
}

export interface EvidenceUpload {
  filename: string;
  mimeType: string;
  dataBase64: string;
  kind: string;
  title?: string | null;
  note?: string | null;
  takenAt?: string | null;
  vehiclePlate?: string | null;
  branchId?: string | null;
  lat?: number | null;
  lng?: number | null;
}

/** POSTs evidence with a real upload-progress callback (0–100). */
export function uploadEvidence<T>(orderId: string, payload: EvidenceUpload, onProgress?: (percent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/orders/${encodeURIComponent(orderId)}/evidence`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let json: { data?: T; error?: { code?: string; message?: string; details?: unknown } } = {};
      try {
        json = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        // non-JSON response (proxy error page)
      }
      if (xhr.status >= 200 && xhr.status < 300 && !json.error) {
        onProgress?.(100);
        resolve(json.data as T);
        return;
      }
      reject(new ApiError(xhr.status || 500, json.error?.code ?? 'ERROR', json.error?.message ?? `So‘rov xatosi (${xhr.status})`, json.error?.details));
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Tarmoq xatosi — rasm yuklanmadi'));
    xhr.onabort = () => reject(new ApiError(0, 'ABORTED', 'Yuklash bekor qilindi'));
    xhr.send(JSON.stringify(payload));
  });
}
