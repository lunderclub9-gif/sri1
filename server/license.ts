import crypto from 'node:crypto';
import { z } from 'zod';

export type LicenseStatus =
  | 'ACTIVE'
  | 'GRACE_PERIOD'
  | 'EXPIRED'
  | 'INVALID_SIGNATURE'
  | 'REVOKED'
  | 'COMPANY_MISMATCH'
  | 'DEV_UNRESTRICTED'
  | 'NOT_ACTIVATED';

export const licensePayloadSchema = z.object({
  licenseId: z.string().trim().min(4).max(80),
  companyId: z.string().trim().min(1).max(80),
  companyName: z.string().trim().min(1).max(160).optional(),
  planCode: z.enum(['STANDARD', 'PRO', 'ENTERPRISE', 'TRIAL']).default('STANDARD'),
  maxDevices: z.number().int().min(1).max(500).default(5),
  graceDays: z.number().int().min(0).max(90).default(14),
  issuedAt: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }),
  features: z.array(z.string().trim().min(1).max(40)).max(50).optional().default([]),
  revoked: z.boolean().optional().default(false),
});

export type LicensePayload = z.infer<typeof licensePayloadSchema>;

export const signedLicenseEnvelopeSchema = z.object({
  payloadJson: z.string().min(2).max(16_000),
  signatureB64: z.string().min(16).max(512),
});

export type SignedLicenseEnvelope = z.infer<typeof signedLicenseEnvelopeSchema>;

export interface LicenseEvaluationResult {
  enforced: boolean;
  validForUse: boolean;
  status: LicenseStatus;
  reason: string;
  payload: LicensePayload | null;
  daysUntilExpiry: number | null;
  graceDaysRemaining: number | null;
  offlineResilient: boolean;
}

const DAY_MS = 86_400_000;

/**
 * Returns the configured Ed25519 public key (SPKI PEM) from the environment.
 * Supports literal `\n` escapes common in `.env` files.
 * Private signing keys must NEVER exist in the repository or client builds.
 */
export function getConfiguredLicensePublicKey(): string | null {
  const raw = (process.env.REVETEMENT_LICENSE_PUBLIC_KEY || '').trim();
  if (!raw) return null;
  return raw.replace(/\\n/g, '\n');
}

export function isLicenseEnforcementEnabled(publicKeyPem?: string | null): boolean {
  const key = publicKeyPem !== undefined ? publicKeyPem : getConfiguredLicensePublicKey();
  return Boolean(key && key.includes('BEGIN PUBLIC KEY'));
}

/**
 * Verifies an Ed25519 detached signature over the exact raw UTF-8 `payloadJson` bytes.
 * Using the raw string avoids canonicalization ambiguity across languages/tools.
 */
export function verifyLicenseSignature(
  payloadJson: string,
  signatureB64: string,
  publicKeyPem: string
): boolean {
  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== 'ed25519') return false;
    const sigBuffer = Buffer.from(signatureB64.trim(), 'base64');
    if (sigBuffer.length !== 64) return false;
    return crypto.verify(null, Buffer.from(payloadJson, 'utf8'), publicKey, sigBuffer);
  } catch {
    return false;
  }
}

/**
 * Parses either a JSON envelope string or a base64url-encoded JSON envelope string.
 */
export function parseLicenseTokenInput(input: string | SignedLicenseEnvelope): SignedLicenseEnvelope | null {
  if (typeof input === 'object' && input !== null) {
    const direct = signedLicenseEnvelopeSchema.safeParse(input);
    return direct.success ? direct.data : null;
  }
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidates = [trimmed];
  if (!trimmed.startsWith('{')) {
    try {
      candidates.push(Buffer.from(trimmed, 'base64url').toString('utf8'));
    } catch {
      // Ignore invalid base64url
    }
    try {
      candidates.push(Buffer.from(trimmed, 'base64').toString('utf8'));
    } catch {
      // Ignore invalid base64
    }
  }
  for (const rawJson of candidates) {
    try {
      const parsed = JSON.parse(rawJson);
      const envelope = signedLicenseEnvelopeSchema.safeParse(parsed);
      if (envelope.success) return envelope.data;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Evaluates a stored or submitted signed license offline using only the Ed25519 public key.
 * Network unavailability never revokes or blocks a valid license within its active or grace window.
 */
export function evaluateLicenseEnvelope(options: {
  envelope: SignedLicenseEnvelope | null;
  expectedCompanyId: string;
  publicKeyPem?: string | null;
  storedStatus?: string | null;
  now?: Date;
}): LicenseEvaluationResult {
  const publicKeyPem = options.publicKeyPem !== undefined ? options.publicKeyPem : getConfiguredLicensePublicKey();
  const enforced = isLicenseEnforcementEnabled(publicKeyPem);
  const nowMs = (options.now ?? new Date()).getTime();

  if (!enforced && !options.envelope) {
    return {
      enforced: false,
      validForUse: true,
      status: 'DEV_UNRESTRICTED',
      reason: 'Aucune clé publique de licence configurée : mode évaluation / déploiement interne sans restriction.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  if (!options.envelope) {
    return {
      enforced: true,
      validForUse: false,
      status: 'NOT_ACTIVATED',
      reason: 'Aucune licence commerciale n’est activée pour cette entreprise.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  if (options.storedStatus === 'REVOKED') {
    return {
      enforced,
      validForUse: false,
      status: 'REVOKED',
      reason: 'Cette licence a été révoquée par l’administrateur.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  if (!publicKeyPem) {
    return {
      enforced: false,
      validForUse: false,
      status: 'INVALID_SIGNATURE',
      reason: 'Clé publique Ed25519 absente : impossible de vérifier la signature de cette licence.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  const signatureOk = verifyLicenseSignature(options.envelope.payloadJson, options.envelope.signatureB64, publicKeyPem);
  if (!signatureOk) {
    return {
      enforced,
      validForUse: false,
      status: 'INVALID_SIGNATURE',
      reason: 'Signature cryptographique Ed25519 invalide ou contenu altéré.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(options.envelope.payloadJson);
  } catch {
    return {
      enforced,
      validForUse: false,
      status: 'INVALID_SIGNATURE',
      reason: 'Contenu JSON de la licence illisible.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  const payloadCheck = licensePayloadSchema.safeParse(parsedRaw);
  if (!payloadCheck.success) {
    return {
      enforced,
      validForUse: false,
      status: 'INVALID_SIGNATURE',
      reason: 'Structure du jeton de licence non conforme.',
      payload: null,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  const payload = payloadCheck.data;

  if (payload.revoked) {
    return {
      enforced,
      validForUse: false,
      status: 'REVOKED',
      reason: 'Cette licence est marquée comme révoquée.',
      payload,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  if (payload.companyId !== options.expectedCompanyId) {
    return {
      enforced,
      validForUse: false,
      status: 'COMPANY_MISMATCH',
      reason: `Cette licence est réservée à l’entreprise « ${payload.companyId} » et ne correspond pas à l’entreprise active.`,
      payload,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  const expiresMs = Date.parse(payload.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return {
      enforced,
      validForUse: false,
      status: 'INVALID_SIGNATURE',
      reason: 'Date d’expiration de licence invalide.',
      payload,
      daysUntilExpiry: null,
      graceDaysRemaining: null,
      offlineResilient: true,
    };
  }

  const diffMs = expiresMs - nowMs;
  if (diffMs >= 0) {
    const daysUntilExpiry = Math.ceil(diffMs / DAY_MS);
    return {
      enforced,
      validForUse: true,
      status: 'ACTIVE',
      reason: `Licence ${payload.planCode} valide hors-ligne (${daysUntilExpiry} jour(s) restant(s)).`,
      payload,
      daysUntilExpiry,
      graceDaysRemaining: payload.graceDays,
      offlineResilient: true,
    };
  }

  const graceEndMs = expiresMs + payload.graceDays * DAY_MS;
  if (nowMs <= graceEndMs) {
    const graceDaysRemaining = Math.max(0, Math.ceil((graceEndMs - nowMs) / DAY_MS));
    return {
      enforced,
      validForUse: true,
      status: 'GRACE_PERIOD',
      reason: `Licence expirée : période de grâce hors-ligne active (${graceDaysRemaining} jour(s) restant(s) avant renouvellement requis).`,
      payload,
      daysUntilExpiry: 0,
      graceDaysRemaining,
      offlineResilient: true,
    };
  }

  return {
    enforced,
    validForUse: false,
    status: 'EXPIRED',
    reason: `Licence expirée au-delà de la période de grâce de ${payload.graceDays} jour(s). Veuillez activer un renouvellement signé.`,
    payload,
    daysUntilExpiry: 0,
    graceDaysRemaining: 0,
    offlineResilient: true,
  };
}
