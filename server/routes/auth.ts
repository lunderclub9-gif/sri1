import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import {
  clearSessionCookie,
  createSession,
  deriveCsrfToken,
  getActiveCompanyId,
  hashPassword,
  isSetupCompleted,
  mapUserRow,
  normalizeUsername,
  requireAuth,
  setSessionCookie,
  USERNAME_REGEX,
  validateCookieCsrf,
  verifyPassword,
} from '../auth';
import { createRateLimiter, getTrustedClientIp, timingSafeStringEqual } from '../security';

export const authRouter = Router();

const authStrictLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 25,
  message: 'Trop de tentatives de connexion. Veuillez patienter avant de réessayer.',
});

const recoverLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Trop de demandes de récupération. Veuillez patienter.',
});

authRouter.get('/status', (req, res) => {
  if (!req.auth && req.hadSessionCookie) {
    clearSessionCookie(req, res);
  }
  res.json({
    setupRequired: !isSetupCompleted(),
    authenticated: Boolean(req.auth),
    sessionExpired: Boolean(!req.auth && req.sessionExpired),
    user: req.auth?.user || null,
    sessionId: req.auth?.sessionId || null,
    csrfToken: req.auth ? deriveCsrfToken(req.auth.sessionId) : null,
  });
});

// One-time Owner activation/claim route — locks itself permanently once claimed or when REVETEMENT_OWNER_PASSCODE is set.
authRouter.post('/setup', authStrictLimiter, (req, res) => {
  if (isSetupCompleted()) {
    res.status(409).json({ error: 'Le compte Propriétaire est déjà activé. Veuillez vous connecter.' });
    return;
  }
  const schema = z.object({
    fullName: z.string().trim().min(2, 'Le nom complet doit contenir au moins 2 caractères.').max(100),
    username: z.string().trim().max(40).optional(),
    email: z.string().trim().email('Adresse e-mail invalide.').max(254),
    password: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères.').max(128),
    deviceName: z.string().max(80).optional(),
    platform: z.enum(['WINDOWS_ERP', 'ANDROID_COMPANION', 'WEB']).optional(),
    companyName: z.string().trim().min(2).max(140).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides.' });
    return;
  }

  const normalizedUsername = normalizeUsername(parsed.data.username);
  if (normalizedUsername && !USERNAME_REGEX.test(normalizedUsername)) {
    res.status(400).json({
      error: "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné).",
    });
    return;
  }

  const db = getDb();
  const { salt, hash } = hashPassword(parsed.data.password);
  const fullName = parsed.data.fullName.trim();
  const email = parsed.data.email.trim().toLowerCase();
  const initials = fullName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'PR';
  const ownerId = `usr-${crypto.randomUUID()}`;

  // Atomic check inside transaction
  db.exec('BEGIN IMMEDIATE;');
  try {
    const check = db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'OWNER' AND password_hash IS NOT NULL")
      .get() as { cnt: number };
    if (Number(check.cnt) > 0) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Le compte Propriétaire est déjà configuré.' });
      return;
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, username, full_name, role, title, phone, avatar_initials, password_salt, password_hash, is_active, created_at)
       VALUES (?, ?, ?, ?, 'OWNER', 'Propriétaire', '', ?, ?, ?, 1, ?)`
    ).run(ownerId, email, normalizedUsername || null, fullName, initials, salt, hash, nowIso);
    db.prepare(
      `INSERT OR IGNORE INTO company_memberships (user_id, company_id, role, created_at)
       VALUES (?, 'default', 'OWNER', ?)`
    ).run(ownerId, nowIso);
    if (parsed.data.companyName) {
      db.prepare("UPDATE companies SET name = ?, updated_at = ? WHERE id = 'default'").run(
        parsed.data.companyName,
        nowIso
      );
      db.prepare("UPDATE company_settings SET company_name = ?, updated_at = ? WHERE id = 'default'").run(
        parsed.data.companyName,
        nowIso
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur activation Propriétaire:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible d’activer le compte Propriétaire pour le moment.' });
    return;
  }

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(ownerId) as Record<string, unknown>;
  const { rawToken, sessionId, expiresAt } = createSession(
    ownerId,
    parsed.data.deviceName || 'Poste Windows ERP',
    parsed.data.platform || 'WINDOWS_ERP',
    getTrustedClientIp(req)
  );
  setSessionCookie(req, res, rawToken);
  logAudit(fullName, 'OWNER', 'OWNER_CLAIMED', 'user', ownerId, 'Activation initiale du compte Propriétaire.');
  res.json({
    token: rawToken,
    sessionId,
    expiresAt,
    csrfToken: deriveCsrfToken(sessionId),
    user: mapUserRow(userRow),
  });
});

authRouter.post('/login', authStrictLimiter, (req, res) => {
  const schema = z.object({
    identifier: z.string().trim().max(254).optional(),
    email: z.string().trim().max(254).optional(),
    password: z.string().min(1, 'Mot de passe requis.').max(128),
    deviceName: z.string().max(80).optional(),
    platform: z.enum(['WINDOWS_ERP', 'ANDROID_COMPANION', 'WEB']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Identifiants invalides.' });
    return;
  }

  const rawIdentifier = (parsed.data.identifier || parsed.data.email || '').trim().toLowerCase();
  if (!rawIdentifier) {
    res.status(400).json({ error: "Veuillez saisir votre adresse e-mail ou votre nom d'utilisateur." });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM users
       WHERE LOWER(email) = ?
          OR (username IS NOT NULL AND username != '' AND LOWER(username) = ?)`
    )
    .get(rawIdentifier, rawIdentifier) as Record<string, unknown> | undefined;

  // Constant-style generic error to prevent account enumeration (Spec 6.3)
  const genericErr = 'Identifiant ou mot de passe incorrect.';
  if (!row || Number(row.is_active) !== 1) {
    // Equalize password-hash timing when the account does not exist or is inactive.
    verifyPassword(parsed.data.password, '00000000000000000000000000000000', '0'.repeat(128));
    res.status(401).json({ error: genericErr });
    return;
  }

  let valid = false;
  const envOwnerPasscode = process.env.REVETEMENT_OWNER_PASSCODE;
  if (String(row.role) === 'OWNER' && envOwnerPasscode && envOwnerPasscode.trim().length >= 8) {
    valid = timingSafeStringEqual(parsed.data.password, envOwnerPasscode.trim());
  } else if (row.password_salt && row.password_hash) {
    valid = verifyPassword(parsed.data.password, String(row.password_salt), String(row.password_hash));
  }

  if (!valid) {
    logAudit('Anonyme', 'PUBLIC', 'LOGIN_FAILED', 'auth', rawIdentifier, 'Échec de connexion (identifiants invalides).');
    res.status(401).json({ error: genericErr });
    return;
  }

  const membershipRow = db
    .prepare(
      `SELECT m.company_id
       FROM company_memberships m
       JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = ? AND c.is_active = 1
       ORDER BY CASE WHEN m.company_id = 'default' THEN 0 ELSE 1 END, m.created_at ASC
       LIMIT 1`
    )
    .get(String(row.id)) as { company_id: string } | undefined;

  let initialCompanyId = membershipRow?.company_id || '';
  if (!initialCompanyId) {
    if (String(row.role) === 'OWNER') {
      initialCompanyId = 'default';
    } else {
      logAudit('Anonyme', 'PUBLIC', 'LOGIN_FAILED', 'auth', rawIdentifier, 'Échec de connexion : aucune société active.');
      res.status(403).json({ error: 'Aucune société active n’est associée à ce compte.' });
      return;
    }
  }

  const { rawToken, sessionId, expiresAt } = createSession(
    String(row.id),
    parsed.data.deviceName || (parsed.data.platform === 'ANDROID_COMPANION' ? 'Compagnon Android' : 'Poste Windows ERP'),
    parsed.data.platform || 'WINDOWS_ERP',
    getTrustedClientIp(req),
    initialCompanyId
  );
  setSessionCookie(req, res, rawToken);
  const user = mapUserRow(row);
  logAudit(user.fullName, user.role, 'LOGIN', 'session', sessionId, `Connexion réussie depuis ${parsed.data.platform || 'WINDOWS_ERP'}.`, { companyId: initialCompanyId, sessionId });
  res.json({
    token: rawToken,
    sessionId,
    companyId: initialCompanyId,
    expiresAt,
    csrfToken: deriveCsrfToken(sessionId),
    user,
  });
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1, 'Mot de passe actuel requis.'),
    newPassword: z.string().min(8, 'Le nouveau mot de passe doit contenir au moins 8 caractères.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.auth!.user.id) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Compte introuvable.' });
    return;
  }

  const envOwnerPasscode = process.env.REVETEMENT_OWNER_PASSCODE;
  if (String(row.role) === 'OWNER' && envOwnerPasscode && envOwnerPasscode.trim().length >= 8) {
    res.status(409).json({
      error: 'Le mot de passe Propriétaire est piloté par la variable serveur REVETEMENT_OWNER_PASSCODE.',
    });
    return;
  }

  const ok = verifyPassword(
    parsed.data.currentPassword,
    String(row.password_salt || ''),
    String(row.password_hash || '')
  );
  if (!ok) {
    res.status(401).json({ error: 'Le mot de passe actuel est incorrect.' });
    return;
  }
  if (parsed.data.newPassword === parsed.data.currentPassword) {
    res.status(400).json({ error: 'Le nouveau mot de passe doit être différent du mot de passe actuel.' });
    return;
  }

  const { salt, hash } = hashPassword(parsed.data.newPassword);
  db.prepare('UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, req.auth!.user.id);
  // Revoke other active sessions so stolen tokens cannot persist
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(
    new Date().toISOString(),
    req.auth!.user.id,
    req.auth!.sessionId
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PASSWORD_CHANGED', 'user', req.auth!.user.id, 'Mot de passe modifié et autres sessions révoquées.');
  res.json({ ok: true });
});

const accountRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  message: 'Trop de demandes de compte. Veuillez réessayer dans quelques minutes.',
});

// Public employee registration is a request only. No user is created before admin approval.
authRouter.post('/request-account', accountRequestLimiter, (req, res) => {
  const schema = z.object({
    fullName: z.string().trim().min(2, 'Le nom complet doit contenir au moins 2 caractères.').max(100),
    username: z.string().trim().max(40).optional(),
    email: z.string().trim().email('Adresse e-mail invalide.').max(254),
    password: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides.' });
    return;
  }
  const normalizedUsername = normalizeUsername(parsed.data.username);
  if (normalizedUsername && !USERNAME_REGEX.test(normalizedUsername)) {
    res.status(400).json({
      error: "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné).",
    });
    return;
  }
  if (!isSetupCompleted()) {
    res.status(409).json({ error: 'L’espace entreprise doit d’abord être initialisé par son Propriétaire.' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const fullName = parsed.data.fullName.trim();
  const { salt, hash } = hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  const id = `areq-${crypto.randomUUID()}`;
  const successMessage =
    'Demande enregistrée avec succès. Votre compte sera activé dès sa validation par l’administrateur de votre entreprise.';
  try {
    db.exec('BEGIN IMMEDIATE;');
    const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    const existingPending = db.prepare(
      "SELECT id FROM account_requests WHERE company_id = 'default' AND LOWER(email) = ? AND status = 'PENDING'"
    ).get(email);
    if (existingUser || existingPending) {
      db.exec('ROLLBACK;');
      res.status(409).json({
        error: existingUser
          ? 'Un compte existe déjà avec cette adresse e-mail. Utilisez « Se connecter ».'
          : 'Une demande de compte est déjà en attente de validation pour cette adresse e-mail.',
      });
      return;
    }
    if (normalizedUsername) {
      const existingUsername = db
        .prepare("SELECT id FROM users WHERE username IS NOT NULL AND username != '' AND LOWER(username) = ?")
        .get(normalizedUsername);
      const pendingUsername = db
        .prepare(
          "SELECT id FROM account_requests WHERE company_id = 'default' AND username IS NOT NULL AND username != '' AND LOWER(username) = ? AND status = 'PENDING'"
        )
        .get(normalizedUsername);
      if (existingUsername || pendingUsername) {
        db.exec('ROLLBACK;');
        res.status(409).json({
          error: existingUsername
            ? "Ce nom d'utilisateur est déjà utilisé. Choisissez-en un autre."
            : "Une demande est déjà en attente avec ce nom d'utilisateur.",
        });
        return;
      }
    }
    db.prepare(
      `INSERT INTO account_requests
       (id, company_id, full_name, username, email, password_salt, password_hash, status, created_at)
       VALUES (?, 'default', ?, ?, ?, ?, ?, 'PENDING', ?)`
    ).run(id, fullName, normalizedUsername || null, email, salt, hash, now);
    logAudit('Anonyme', 'PUBLIC', 'ACCOUNT_REQUESTED', 'account_request', id, 'Nouvelle demande de création de compte reçue.', { companyId: 'default' });
    db.exec('COMMIT;');
    res.status(202).json({ message: successMessage });
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch { /* transaction may already be closed */ }
    console.error('[REVÊTEMENT] Account request failed:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible d’enregistrer la demande pour le moment.' });
  }
});

authRouter.post('/recover', recoverLimiter, (req, res) => {
  // Never reveal whether an account exists and never falsely claim an email was sent.
  const identifier = typeof req.body?.identifier === 'string'
    ? req.body.identifier.trim()
    : typeof req.body?.email === 'string'
    ? req.body.email.trim()
    : '';
  if (!identifier) {
    res.status(400).json({ error: "Veuillez renseigner votre adresse e-mail ou votre nom d'utilisateur." });
    return;
  }
  logAudit('Anonyme', 'PUBLIC', 'RECOVERY_REQUEST', 'auth', 'recover', 'Consultation de la procédure de récupération de mot de passe.');
  res.json({
    message:
      'Aucun e-mail automatique n’est envoyé depuis ce serveur. Contactez directement l’administrateur de votre entreprise afin qu’il réinitialise votre mot de passe depuis l’espace Administration → Utilisateurs.',
  });
});

authRouter.post('/logout', (req, res) => {
  if (req.auth) {
    const csrf = validateCookieCsrf(req);
    if (!csrf.ok) {
      res.status(403).json({ error: csrf.error || 'Déconnexion refusée (protection CSRF).' });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), req.auth.sessionId);
    logAudit(req.auth.user.fullName, req.auth.user.role, 'LOGOUT', 'session', req.auth.sessionId, 'Déconnexion utilisateur.');
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    user: req.auth!.user,
    sessionId: req.auth!.sessionId,
    csrfToken: deriveCsrfToken(req.auth!.sessionId),
  });
});

authRouter.get('/permissions', requireAuth, async (req, res) => {
  const { ROLE_PERMISSIONS } = await import('../../src/domain/rbac');
  const role = req.auth!.user.role;
  res.json({
    role,
    permissions: ROLE_PERMISSIONS[role] || {},
  });
});

authRouter.get('/sessions', requireAuth, (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const activeCompanyId = getActiveCompanyId(req);
  const rows =
    role === 'OWNER'
      ? db
          .prepare(
            `SELECT s.*, u.full_name AS user_name FROM sessions s JOIN users u ON u.id = s.user_id ORDER BY s.last_active_at DESC LIMIT 50`
          )
          .all()
      : role === 'ADMIN'
      ? db
          .prepare(
            `SELECT s.*, u.full_name AS user_name
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.company_id = ? AND u.role != 'OWNER'
             ORDER BY s.last_active_at DESC LIMIT 50`
          )
          .all(activeCompanyId)
      : db
          .prepare(
            `SELECT s.*, u.full_name AS user_name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? ORDER BY s.last_active_at DESC LIMIT 20`
          )
          .all(req.auth!.user.id);

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      deviceName: String(r.device_name),
      platform: String(r.platform),
      ipAddress: String(r.ip_address),
      createdAt: String(r.created_at),
      lastActiveAt: String(r.last_active_at),
      revokedAt: r.revoked_at ? String(r.revoked_at) : null,
      isCurrent: String(r.id) === req.auth!.sessionId,
    }))
  );
});

authRouter.post('/sessions/:id/revoke', requireAuth, (req, res) => {
  const targetId = String(req.params.id);
  const db = getDb();
  const row = db
    .prepare('SELECT s.*, u.role AS target_role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?')
    .get(targetId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Session introuvable.' });
    return;
  }
  const actorRole = req.auth!.user.role;
  const activeCompanyId = getActiveCompanyId(req);
  const sameUser = String(row.user_id) === req.auth!.user.id;
  const sameCompany = String(row.company_id || 'default') === activeCompanyId;
  const isOwner = actorRole === 'OWNER';
  const isCompanyAdminAllowed = actorRole === 'ADMIN' && sameCompany && String(row.target_role) !== 'OWNER';

  if (!isOwner && !isCompanyAdminAllowed && !sameUser) {
    res.status(403).json({ error: 'Vous ne pouvez révoquer que vos propres appareils ou ceux de votre société.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now, targetId);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'DEVICE_REVOKED',
    'session',
    targetId,
    `Révocation immédiate de l’appareil ${String(row.device_name)}.`,
    { companyId: activeCompanyId, sessionId: req.auth?.sessionId }
  );
  res.json({ ok: true, revokedAt: now });
});
