import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db';
import {
  getAllowedOrigins,
  isAllowedOrigin,
  isSecureRequest,
  timingSafeStringEqual,
} from './security';
import { hasPermission } from '../src/domain/rbac';
import type { ModuleResource, PermissionAction, RoleKey, UserProfile } from '../src/types/domain';

export const SESSION_COOKIE_NAME = 'revetement_session';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const EPHEMERAL_CSRF_SECRET = crypto.randomBytes(32).toString('hex');

function getCsrfSecret(): string {
  const configured = process.env.REVETEMENT_SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_CSRF_SECRET;
}

export function warnIfSessionSecretWeak(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const configured = process.env.REVETEMENT_SESSION_SECRET?.trim();
  if (!configured || configured.length < 16) {
    console.warn(
      '[REVÊTEMENT] AVERTISSEMENT SÉCURITÉ : REVETEMENT_SESSION_SECRET est absent ou inférieur à 16 caractères. Les jetons CSRF changeront à chaque redémarrage du serveur. Définissez une valeur stable (>= 32 caractères) dans la configuration serveur.'
    );
  }
}

/**
 * Derives a deterministic per-session HMAC-SHA256 CSRF token.
 * No extra database columns or migrations are required.
 */
export function deriveCsrfToken(sessionId: string): string {
  return crypto
    .createHmac('sha256', getCsrfSecret())
    .update(`revetement-csrf:${sessionId}`, 'utf8')
    .digest('base64url');
}

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  if (!salt || !storedHash) return false;
  const computed = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(storedHash, 'hex');
  if (computed.length !== target.length) return false;
  return crypto.timingSafeEqual(computed, target);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function isSetupCompleted(): boolean {
  const envPasscode = process.env.REVETEMENT_OWNER_PASSCODE;
  if (envPasscode && envPasscode.trim().length >= 8) return true;
  const db = getDb();
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'OWNER' AND password_hash IS NOT NULL")
    .get() as { cnt: number };
  return Number(row?.cnt ?? 0) > 0;
}

export interface AuthSession {
  sessionId: string;
  companyId: string;
  user: UserProfile;
}

export function getActiveCompanyId(req: Request): string {
  return req.auth?.companyId || 'default';
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthSession;
      authViaCookie?: boolean;
      hadSessionCookie?: boolean;
      sessionExpired?: boolean;
    }
  }
}

export function createSession(
  userId: string,
  deviceName: string,
  platform: 'WINDOWS_ERP' | 'ANDROID_COMPANION' | 'WEB',
  ipAddress: string,
  companyId = 'default'
): { rawToken: string; sessionId: string; expiresAt: string } {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const sessionId = `ses-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, company_id, device_name, platform, ip_address, created_at, last_active_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, tokenHash, userId, companyId || 'default', deviceName.slice(0, 80), platform, ipAddress.slice(0, 64), now.toISOString(), now.toISOString(), expiresAt);

  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now.toISOString(), userId);
  return { rawToken, sessionId, expiresAt };
}

function buildCookieAttrs(req: Request, rawToken: string, maxAgeSeconds: number): string {
  const isHttps = isSecureRequest(req);
  const isProd = process.env.NODE_ENV === 'production';
  const sameSitePref = String(process.env.REVETEMENT_COOKIE_SAMESITE || '').trim().toLowerCase();
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    // Standalone production HTTPS defaults to SameSite=Lax for strong CSRF isolation
    // while persisting reliably in Windows WebView2 and browsers.
    // Non-production preview / explicit iframe mode emits SameSite=None; Partitioned.
    const useNone = sameSitePref === 'none' || (!isProd && sameSitePref !== 'lax');
    if (useNone) {
      attrs.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      attrs.push('Secure', 'SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  res.setHeader('Set-Cookie', buildCookieAttrs(req, rawToken, Math.floor(SESSION_TTL_MS / 1000)));
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', buildCookieAttrs(req, '', 0));
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      // Safely ignore malformed percent-encoded cookie values instead of throwing 500
    }
  }
  return out;
}

export const USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{2,39}$/;

export function normalizeUsername(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function mapUserRow(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    username: row.username ? String(row.username) : '',
    fullName: String(row.full_name),
    role: String(row.role) as RoleKey,
    title: String(row.title),
    phone: String(row.phone || ''),
    avatarInitials: String(row.avatar_initials),
    isActive: Number(row.is_active) === 1,
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    createdAt: String(row.created_at),
  };
}

export function attachAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let rawToken: string | undefined;
  let viaCookie = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate) {
      rawToken = candidate;
    }
  } else {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (Object.prototype.hasOwnProperty.call(cookies, SESSION_COOKIE_NAME)) {
      req.hadSessionCookie = true;
      const candidate = cookies[SESSION_COOKIE_NAME];
      // Reject obviously malformed tokens (empty, control chars, absurd length)
      if (candidate && candidate.length >= 16 && candidate.length <= 256 && !/[\s;]/.test(candidate)) {
        rawToken = candidate;
        viaCookie = true;
      }
    } else if (req.headers.cookie && req.headers.cookie.includes(`${SESSION_COOKIE_NAME}=`)) {
      req.hadSessionCookie = true;
    }
  }

  if (!rawToken) return next();

  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.company_id AS session_company_id, s.expires_at, s.revoked_at, s.last_active_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    if (viaCookie) req.sessionExpired = true;
    return next();
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (row.revoked_at || Number(row.is_active) !== 1 || String(row.expires_at) < nowIso) {
    if (viaCookie) req.sessionExpired = true;
    return next();
  }

  const lastActiveMs = Date.parse(String(row.last_active_at || ''));
  if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs >= SESSION_TOUCH_INTERVAL_MS) {
    db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(nowIso, String(row.session_id));
  }

  const activeCompanyId = row.session_company_id ? String(row.session_company_id) : 'default';
  const userProfile = mapUserRow(row);
  if (userProfile.role !== 'OWNER') {
    const membership = db
      .prepare('SELECT 1 FROM company_memberships WHERE user_id = ? AND company_id = ?')
      .get(userProfile.id, activeCompanyId);
    if (!membership) {
      if (viaCookie) req.sessionExpired = true;
      return next();
    }
  }
  req.auth = {
    sessionId: String(row.session_id),
    companyId: activeCompanyId,
    user: userProfile,
  };
  req.authViaCookie = viaCookie;
  next();
}

/**
 * Validates dual-layer CSRF protection for cookie-authenticated mutations:
 * 1. Origin / Referer host check (and Sec-Fetch-Site rejection for cross-site requests)
 *    against the trusted host or explicit allowlist — never bypassed by X-Requested-With.
 * 2. Per-session HMAC-SHA256 CSRF token check (`X-CSRF-Token`) compared in constant time.
 *
 * Requests authenticated exclusively via `Authorization: Bearer` (Android native client)
 * are exempt because browsers never send Bearer headers automatically.
 */
export function validateCookieCsrf(req: Request): { ok: boolean; error?: string } {
  if (!req.authViaCookie) return { ok: true };
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return { ok: true };

  const allowedOrigins = getAllowedOrigins();
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();

  if (originHeader) {
    if (!isAllowedOrigin(req, originHeader, allowedOrigins)) {
      return { ok: false, error: 'Origine de requête non autorisée (protection CSRF).' };
    }
  } else if (refererHeader) {
    if (!isAllowedOrigin(req, refererHeader, allowedOrigins)) {
      return { ok: false, error: 'Référent de requête non autorisé (protection CSRF).' };
    }
  } else if (fetchSite === 'cross-site') {
    return { ok: false, error: 'Requête inter-sites refusée (protection CSRF).' };
  }

  if (!req.auth?.sessionId) {
    return { ok: false, error: 'Session invalide (protection CSRF).' };
  }
  const csrfHeader = typeof req.headers['x-csrf-token'] === 'string' ? req.headers['x-csrf-token'].trim() : '';
  if (!csrfHeader || !timingSafeStringEqual(csrfHeader, deriveCsrfToken(req.auth.sessionId))) {
    return { ok: false, error: 'Jeton CSRF manquant ou invalide. Rechargez la page et réessayez.' };
  }

  return { ok: true };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({ error: 'Authentification requise. Veuillez vous connecter.' });
    return;
  }
  const csrf = validateCookieCsrf(req);
  if (!csrf.ok) {
    res.status(403).json({ error: csrf.error || 'Requête refusée (protection CSRF).' });
    return;
  }
  next();
}

export function requirePermission(resource: ModuleResource, action: PermissionAction = 'view') {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (!hasPermission(req.auth.user.role, resource, action)) {
      res.status(403).json({
        error: `Accès refusé : votre rôle (${req.auth.user.role}) n’a pas la permission « ${action} » sur « ${resource} ».`,
      });
      return;
    }
    next();
  };
}
