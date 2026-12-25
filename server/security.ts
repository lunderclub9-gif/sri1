import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

/**
 * Constant-time string comparison via SHA-256 digests so length differences
 * do not leak timing information.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Sanitize filenames placed into Content-Disposition headers (blocks CRLF injection,
 * quotes, backslashes, and path traversal).
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[/\\]/g, '_').replace(/[\r\n"]/g, '').trim();
  const safe = base.replace(/[^\p{L}\p{N}._()\- ]/gu, '_').slice(0, 140);
  return safe || 'document';
}

export type TrustProxySetting = false | 'loopback' | number | string[];

/**
 * Resolves the explicit Express `trust proxy` configuration from REVETEMENT_TRUST_PROXY.
 *
 * Security model:
 * - Default is `false` (do NOT trust any X-Forwarded-* headers on direct connections).
 * - Recommended behind a local reverse proxy (e.g. Caddy on the same Windows PC):
 *   `REVETEMENT_TRUST_PROXY=loopback` (trusts 127.0.0.1 / ::1 only).
 * - Explicit comma-separated IPs/CIDRs or a bounded hop count (1..3) are allowed.
 * - Blanket values (`true`, `*`, `all`) are explicitly rejected and fall back to `false`
 *   so forged client headers can never spoof IP addresses, hosts, or HTTPS status.
 */
export function resolveTrustProxyConfig(raw = process.env.REVETEMENT_TRUST_PROXY): TrustProxySetting {
  const val = String(raw ?? '').trim();
  if (!val || val.toLowerCase() === 'false' || val === '0') {
    return false;
  }
  const lower = val.toLowerCase();
  if (lower === 'true' || lower === '*' || lower === 'all') {
    console.warn(
      '[REVÊTEMENT] REVETEMENT_TRUST_PROXY=' +
        val +
        ' refusé (confiance globale dangereuse). Retour sécurisé à false. Utilisez "loopback" ou des IP explicites.'
    );
    return false;
  }
  if (lower === 'loopback') {
    return 'loopback';
  }
  if (/^[1-3]$/.test(val)) {
    return Number(val);
  }
  const entries = val
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  // Allow only IPv4/IPv6 addresses or CIDR blocks, rejecting wildcards
  const safeIpOrCidr = /^[0-9a-fA-F:.]+(\/\d{1,3})?$/;
  if (entries.length > 0 && entries.every((e) => safeIpOrCidr.test(e))) {
    return entries;
  }
  console.warn(
    `[REVÊTEMENT] REVETEMENT_TRUST_PROXY invalide ("${val}"). Retour sécurisé à false.`
  );
  return false;
}

/**
 * Returns true ONLY when the direct TCP peer matches Express's configured trust proxy rule.
 */
export function isFromTrustedProxy(req: Request): boolean {
  const remoteAddr = req.socket?.remoteAddress || '';
  if (!remoteAddr) return false;
  const appRef = req.app;
  if (!appRef || typeof appRef.get !== 'function') return false;
  const trustFn = appRef.get('trust proxy fn') as ((addr: string, hop: number) => boolean) | undefined;
  if (typeof trustFn !== 'function') return false;
  try {
    return Boolean(trustFn(remoteAddr, 0));
  } catch {
    return false;
  }
}

/**
 * Derives the client IP safely from Express's `trust proxy` resolution.
 * Never reads raw `X-Forwarded-For` directly, preventing rate-limit bypasses
 * and forged audit/session IP entries from direct clients.
 */
export function getTrustedClientIp(req: Request): string {
  const ip = typeof req.ip === 'string' && req.ip.trim() ? req.ip.trim() : '';
  const fallback = req.socket?.remoteAddress || 'unknown';
  const raw = ip || fallback;
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

/**
 * Detects HTTPS safely:
 * - True when the underlying socket is TLS (`req.socket.encrypted`).
 * - True when Express marks `req.secure === true` (which checks `X-Forwarded-Proto`
 *   ONLY if the peer matches the configured `trust proxy` rule).
 * Never trusts raw `X-Forwarded-Proto` from untrusted direct clients.
 */
export function isSecureRequest(req: Request): boolean {
  if (Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)) {
    return true;
  }
  if (!isFromTrustedProxy(req)) {
    return false;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

/**
 * Returns the canonical request host (host[:port]), honoring `X-Forwarded-Host`
 * ONLY when received from a configured trusted proxy.
 */
export function getTrustedHost(req: Request): string {
  if (isFromTrustedProxy(req)) {
    const fwd = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (fwd && /^[a-z0-9.\-:\[\]]+$/.test(fwd)) {
      return fwd;
    }
  }
  const host = String(req.headers.host || '').trim().toLowerCase();
  return /^[a-z0-9.\-:\[\]]+$/.test(host) ? host : '';
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory fixed-window rate limiter designed for
 * low-RAM single-node deployments (e.g., Windows 11 PC with 4 GB RAM).
 * Uses trusted client IP derivation and caps bucket cardinality to prevent memory exhaustion.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
  keyFn?: (req: Request) => string;
  maxBuckets?: number;
}) {
  const buckets = new Map<string, RateBucket>();
  const maxBuckets = options.maxBuckets ?? 10_000;

  // Periodically prune expired entries to keep memory bounded
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(60_000, options.windowMs));
  if (typeof cleanup.unref === 'function') {
    cleanup.unref();
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = options.keyFn ? options.keyFn(req) : getTrustedClientIp(req);

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= maxBuckets) {
        // Evict oldest entries first to keep heap strictly bounded on 4 GB RAM hosts
        const firstKey = buckets.keys().next().value;
        if (firstKey !== undefined) {
          buckets.delete(firstKey);
        }
      }
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: options.message });
      return;
    }

    next();
  };
}

/**
 * Normalizes and parses REVETEMENT_ALLOWED_ORIGINS plus Tauri desktop origins.
 */
export function getAllowedOrigins(): Set<string> {
  const defaultDesktopOrigins = [
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
  ];
  const envOrigins = (process.env.REVETEMENT_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .flatMap((raw) => {
      try {
        const u = new URL(raw);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          return [u.origin.toLowerCase()];
        }
      } catch {
        // ignore invalid origin entries
      }
      return [];
    });

  return new Set([...defaultDesktopOrigins, ...envOrigins]);
}

/**
 * Checks whether a supplied Origin (or Referer) matches either the trusted request
 * host or the explicit allowlist.
 */
export function isAllowedOrigin(req: Request, rawOrigin: string, allowedSet = getAllowedOrigins()): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return false;
  }
  const normalizedOrigin = parsed.origin.toLowerCase();
  if (allowedSet.has(normalizedOrigin)) {
    return true;
  }
  const expectedHost = getTrustedHost(req);
  if (!expectedHost) {
    return false;
  }
  return parsed.host.toLowerCase() === expectedHost;
}

/**
 * Configure explicit origin allowlist CORS for desktop (Tauri) and LAN/HTTPS clients.
 * Never returns wildcard '*' when credentials are allowed.
 * Never trusts spoofed X-Forwarded-Host headers from untrusted peers.
 */
export function createCorsMiddleware() {
  const allowedSet = getAllowedOrigins();

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    let allowed = false;
    if (origin) {
      allowed = isAllowedOrigin(req, origin, allowedSet);
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type,Authorization,X-CSRF-Token,X-Requested-With,Idempotency-Key,skip_zrok_interstitial'
        );
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(origin && !allowed ? 403 : 204).end();
      return;
    }
    next();
  };
}

const ZIP_EXTENSIONS = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods']);
const OLE2_EXTENSIONS = new Set(['.doc', '.xls', '.ppt']);
const TEXT_EXTENSIONS = new Set(['.txt', '.csv']);

export interface FileValidationResult {
  valid: boolean;
  detectedMimeType?: string;
  error?: string;
}

/**
 * Validates actual file bytes (magic numbers / signatures) against the declared extension.
 * Prevents disguised executables, scripts, HTML, or SVG payloads.
 */
export function validateUploadedFileContent(ext: string, buffer: Buffer): FileValidationResult {
  const lowerExt = ext.toLowerCase();
  if (buffer.length === 0) {
    return { valid: false, error: 'Le fichier est vide.' };
  }
  if (buffer.length > 10 * 1024 * 1024) {
    return { valid: false, error: 'La taille du fichier dépasse la limite autorisée (10 Mo).' };
  }

  // Block common executable headers regardless of extension (PE/MZ, ELF, Mach-O, shebang)
  const isPE = buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a;
  const isELF = buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46;
  const isShebang = buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21;
  if (isPE || isELF || isShebang) {
    return { valid: false, error: 'Contenu exécutable détecté et refusé par sécurité.' };
  }

  // Block HTML/SVG script sniffing in non-text uploads or disguised HTML
  const headText = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<svg')
  ) {
    return { valid: false, error: 'Les fichiers HTML ou SVG actifs ne sont pas autorisés.' };
  }

  if (lowerExt === '.pdf') {
    const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    return isPdf
      ? { valid: true, detectedMimeType: 'application/pdf' }
      : { valid: false, error: 'Signature PDF invalide : le contenu ne correspond pas à un document PDF.' };
  }

  if (lowerExt === '.png') {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ok = buffer.length >= 8 && buffer.subarray(0, 8).equals(sig);
    return ok
      ? { valid: true, detectedMimeType: 'image/png' }
      : { valid: false, error: 'Signature PNG invalide.' };
  }

  if (lowerExt === '.jpg' || lowerExt === '.jpeg') {
    const ok = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    return ok
      ? { valid: true, detectedMimeType: 'image/jpeg' }
      : { valid: false, error: 'Signature JPEG invalide.' };
  }

  if (lowerExt === '.webp') {
    const ok =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return ok
      ? { valid: true, detectedMimeType: 'image/webp' }
      : { valid: false, error: 'Signature WEBP invalide.' };
  }

  if (ZIP_EXTENSIONS.has(lowerExt)) {
    const ok =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
      (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
    const mimeMap: Record<string, string> = {
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.odt': 'application/vnd.oasis.opendocument.text',
      '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
    };
    return ok
      ? { valid: true, detectedMimeType: mimeMap[lowerExt] }
      : { valid: false, error: `Signature archive Office invalide pour ${lowerExt}.` };
  }

  if (OLE2_EXTENSIONS.has(lowerExt)) {
    const sig = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const ok = buffer.length >= 8 && buffer.subarray(0, 8).equals(sig);
    const mimeMap: Record<string, string> = {
      '.doc': 'application/msword',
      '.xls': 'application/vnd.ms-excel',
      '.ppt': 'application/vnd.ms-powerpoint',
    };
    return ok
      ? { valid: true, detectedMimeType: mimeMap[lowerExt] }
      : { valid: false, error: `Signature document Office invalide pour ${lowerExt}.` };
  }

  if (TEXT_EXTENSIONS.has(lowerExt)) {
    // Reject binary null bytes inside text/CSV
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0x00)) {
      return { valid: false, error: 'Contenu binaire détecté dans un fichier texte/CSV.' };
    }
    return {
      valid: true,
      detectedMimeType: lowerExt === '.csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8',
    };
  }

  return { valid: false, error: `Format de fichier non pris en charge (${lowerExt}).` };
}
