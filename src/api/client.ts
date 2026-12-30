import type { OutboxOperation } from '../types/domain';

let inMemoryToken: string | null = null;
let inMemoryCsrfToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setMemoryToken(token: string | null): void {
  inMemoryToken = token;
}

export function getMemoryToken(): string | null {
  return inMemoryToken;
}

export function setMemoryCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  isNetworkError: boolean;
  isTimeout: boolean;

  constructor(status: number, message: string, opts?: { isNetworkError?: boolean; isTimeout?: boolean }) {
    super(message);
    this.status = status;
    this.isNetworkError = Boolean(opts?.isNetworkError);
    this.isTimeout = Boolean(opts?.isTimeout);
  }
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isAuthEntryRoute(path: string): boolean {
  return (
    path.startsWith('/api/auth/login') ||
    path.startsWith('/api/auth/setup') ||
    path.startsWith('/api/auth/request-account') ||
    path.startsWith('/api/auth/recover') ||
    path.startsWith('/api/auth/status')
  );
}

function addZrokInterstitialBypass(headers: Headers, targetPath: string): void {
  if (typeof window === 'undefined') return;
  try {
    const target = new URL(targetPath, window.location.href);
    const host = target.hostname.toLowerCase();
    if (host === 'zrok.io' || host.endsWith('.zrok.io')) {
      headers.set('skip_zrok_interstitial', '1');
    }
  } catch {
    // Leave non-URL request targets unchanged.
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string; timeoutMs?: number } = {}
): Promise<T> {
  const { idempotencyKey, timeoutMs = 15_000, ...fetchOptions } = options;
  const method = String(fetchOptions.method || 'GET').toUpperCase();
  const headers = new Headers(fetchOptions.headers || {});
  addZrokInterstitialBypass(headers, path);
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (inMemoryCsrfToken && MUTATION_METHODS.has(method)) {
    headers.set('X-CSRF-Token', inMemoryCsrfToken);
  }
  if (idempotencyKey) {
    headers.set('Idempotency-Key', idempotencyKey);
  }

  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  if (fetchOptions.signal) {
    if (fetchOptions.signal.aborted) controller.abort();
    else fetchOptions.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchOptions,
      method,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    throw new ApiError(
      0,
      aborted
        ? 'Le serveur met trop de temps à répondre. Vérifiez votre connexion et réessayez.'
        : 'Impossible de joindre le serveur REVÊTEMENT. Vérifiez votre réseau (Wi-Fi/4G) ou l’état du serveur.',
      { isNetworkError: true, isTimeout: aborted }
    );
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (res.status === 401 && !isAuthEntryRoute(path)) {
    inMemoryToken = null;
    inMemoryCsrfToken = null;
    if (onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
  }

  if (res.headers.get('Content-Type')?.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      throw new ApiError(res.status, data?.error || `Erreur serveur (${res.status})`);
    }
    return data as T;
  }

  if (!res.ok) {
    throw new ApiError(res.status, `Erreur serveur (${res.status})`);
  }
  return (await res.text()) as unknown as T;
}

export async function flushOutboxOperation(op: OutboxOperation): Promise<unknown> {
  return apiRequest(op.endpoint, {
    method: op.method,
    body: JSON.stringify(op.payload),
    idempotencyKey: op.idempotencyKey,
  });
}

/**
 * Neutralizes spreadsheet formula injection (CSV cells starting with =, +, -, @, tab, or CR)
 * by prefixing a single quote so spreadsheet tools treat the value as literal text.
 */
export function neutralizeCsvCell(value: string | number): string {
  const s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function downloadCsv(fileName: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (cell: string | number) => {
    const s = neutralizeCsvCell(cell);
    if (s.includes(';') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(';'), ...rows.map((r) => r.map(escapeCell).join(';'))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function downloadAuthorizedFile(path: string, fileName: string): Promise<void> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'REVETEMENT-WebClient');
  addZrokInterstitialBypass(headers, path);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(path, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new ApiError(res.status, 'Téléchargement indisponible pour ce document.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function fetchAuthorizedBlobUrl(path: string): Promise<{ url: string; mimeType: string }> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'REVETEMENT-WebClient');
  addZrokInterstitialBypass(headers, path);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(path, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new ApiError(res.status, 'Aperçu indisponible pour ce document.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return { url, mimeType: blob.type || res.headers.get('Content-Type') || 'application/octet-stream' };
}


