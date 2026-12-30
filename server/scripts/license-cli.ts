/**
 * REVÊTEMENT — Outil éditeur hors-ligne de génération et signature de licences Ed25519.
 *
 * IMPORTANT SÉCURITÉ :
 * - Conservez TOUJOURS la clé privée hors du dépôt et hors des postes clients.
 * - Déployez uniquement la clé publique SPKI PEM via REVETEMENT_LICENSE_PUBLIC_KEY.
 *
 * Exemples :
 *   npm run license:keygen
 *   npm run license:issue -- --private ./vendor-private.pem --company cmp-1234 --name "SARL Atlas" --plan PRO --days 365 --devices 15
 *   npm run license:verify -- --public ./vendor-public.pem --company cmp-1234 --token "<base64url>"
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { COMMERCIAL_PLAN_MAP, type CommercialPlanCode } from '../../src/domain/plans';
import { evaluateLicenseEnvelope, parseLicenseTokenInput } from '../license';

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

function runKeygen(args: Record<string, string>): void {
  const outDir = args['out-dir'] ? path.resolve(args['out-dir']) : null;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const privPath = path.join(outDir, 'revetement-license-private.pem');
    const pubPath = path.join(outDir, 'revetement-license-public.pem');
    fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
    fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });
    console.log(`Paire de clés Ed25519 écrite dans ${outDir}`);
    console.log(`- Privée (à garder SECRÈTE hors du dépôt) : ${privPath}`);
    console.log(`- Publique (REVETEMENT_LICENSE_PUBLIC_KEY) : ${pubPath}`);
    return;
  }

  console.log('=== CLÉ PUBLIQUE (REVETEMENT_LICENSE_PUBLIC_KEY) ===');
  console.log(publicKey.trim());
  console.log('\n=== CLÉ PRIVÉE (GARDEZ-LA STRICTEMENT SECRÈTE HORS DU DÉPÔT) ===');
  console.log(privateKey.trim());
}

export function signCommercialLicense(params: {
  privateKeyPem: string;
  companyId: string;
  companyName?: string;
  planCode: CommercialPlanCode;
  days: number;
  maxDevices?: number;
  graceDays?: number;
  licenseId?: string;
  now?: Date;
}): { envelope: { payloadJson: string; signatureB64: string }; tokenBase64Url: string } {
  const plan = COMMERCIAL_PLAN_MAP[params.planCode];
  if (!plan) {
    throw new Error(`Formule inconnue : ${params.planCode}`);
  }
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, params.days) * 86_400_000);
  const licenseId =
    params.licenseId ||
    `LIC-${now.getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const payload = {
    licenseId,
    companyId: params.companyId.trim(),
    ...(params.companyName ? { companyName: params.companyName.trim() } : {}),
    planCode: params.planCode,
    maxDevices: params.maxDevices ?? plan.maxDevices,
    graceDays: params.graceDays ?? plan.graceDays,
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    features: [...plan.features],
    revoked: false,
  };

  const payloadJson = JSON.stringify(payload);
  const privateKey = crypto.createPrivateKey(params.privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('La clé privée doit être de type Ed25519.');
  }
  const signatureB64 = crypto.sign(null, Buffer.from(payloadJson, 'utf8'), privateKey).toString('base64');
  const envelope = { payloadJson, signatureB64 };
  const tokenBase64Url = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64url');
  return { envelope, tokenBase64Url };
}

function runIssue(args: Record<string, string>): void {
  const privPath = args.private;
  const companyId = args.company;
  if (!privPath || !companyId) {
    console.error('Usage : license-cli.ts issue --private <pem> --company <id> [--name "Société"] [--plan STANDARD|PRO|ENTERPRISE|TRIAL] [--days 365] [--devices 15] [--grace 14]');
    process.exit(1);
  }
  const planRaw = (args.plan || 'STANDARD').toUpperCase() as CommercialPlanCode;
  if (!COMMERCIAL_PLAN_MAP[planRaw]) {
    console.error(`Formule invalide : ${planRaw}. Attendu : TRIAL, STANDARD, PRO ou ENTERPRISE.`);
    process.exit(1);
  }
  const privateKeyPem = fs.readFileSync(path.resolve(privPath), 'utf8');
  const days = Math.max(1, Number(args.days || (planRaw === 'TRIAL' ? 14 : 365)));
  const maxDevices = args.devices ? Math.max(1, Number(args.devices)) : undefined;
  const graceDays = args.grace ? Math.max(0, Number(args.grace)) : undefined;

  const signed = signCommercialLicense({
    privateKeyPem,
    companyId,
    companyName: args.name,
    planCode: planRaw,
    days,
    maxDevices,
    graceDays,
    licenseId: args.id,
  });

  console.log('=== JETON JSON (à coller dans Administration → Configuration → Licence) ===');
  console.log(JSON.stringify(signed.envelope));
  console.log('\n=== JETON BASE64URL COMPACT ===');
  console.log(signed.tokenBase64Url);
}

function runVerify(args: Record<string, string>): void {
  const pubPath = args.public;
  const companyId = args.company;
  const rawToken = args.token;
  if (!pubPath || !companyId || !rawToken) {
    console.error('Usage : license-cli.ts verify --public <pem> --company <id> --token <json|base64url>');
    process.exit(1);
  }
  const publicKeyPem = fs.readFileSync(path.resolve(pubPath), 'utf8');
  const envelope = parseLicenseTokenInput(rawToken);
  if (!envelope) {
    console.error('Format de jeton invalide.');
    process.exit(1);
  }
  const result = evaluateLicenseEnvelope({
    envelope,
    expectedCompanyId: companyId,
    publicKeyPem,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.validForUse) process.exit(2);
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]).endsWith('license-cli.ts');
if (isCliEntry) {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (command === 'keygen') runKeygen(args);
  else if (command === 'issue') runIssue(args);
  else if (command === 'verify') runVerify(args);
  else {
    console.log('Commandes disponibles : keygen | issue | verify');
    process.exit(1);
  }
}
