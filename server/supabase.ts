/**
 * Server-side Supabase REST & Storage client (zero extra dependencies — uses native fetch).
 * IMPORTANT: Never import this file from frontend code or expose SUPABASE_SERVICE_ROLE_KEY
 * to web, Windows, or Android clients.
 */

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
  bucket: string;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'revetement-documents').trim();
  if (!url || !serviceRoleKey) return null;
  return { url, serviceRoleKey, bucket };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

function makeHeaders(cfg: SupabaseConfig, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export async function supabaseHealthCheck(): Promise<{ reachable: boolean; error?: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg) return { reachable: false, error: 'SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY non configuré.' };
  try {
    const res = await fetch(`${cfg.url}/rest/v1/companies?select=id&limit=1`, {
      method: 'GET',
      headers: makeHeaders(cfg),
    });
    if (!res.ok) {
      return { reachable: false, error: `HTTP ${res.status}: ${await res.text()}` };
    }
    return { reachable: true };
  } catch (err) {
    return { reachable: false, error: err instanceof Error ? err.message : 'Erreur réseau Supabase' };
  }
}

export async function supabaseUpsert<T extends Record<string, unknown>>(
  table: string,
  rows: T[],
  onConflict?: string
): Promise<T[]> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase non configuré côté serveur.');
  if (rows.length === 0) return [];
  const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
  const res = await fetch(`${cfg.url}/rest/v1/${encodeURIComponent(table)}${qs}`, {
    method: 'POST',
    headers: makeHeaders(cfg, {
      Prefer: 'resolution=merge-duplicates,return=representation',
    }),
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase upsert ${table} échoué (${res.status}): ${text.slice(0, 400)}`);
  }
  return (await res.json()) as T[];
}

export async function supabaseCount(table: string): Promise<number> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase non configuré côté serveur.');
  const res = await fetch(`${cfg.url}/rest/v1/${encodeURIComponent(table)}?select=*`, {
    method: 'HEAD',
    headers: makeHeaders(cfg, { Prefer: 'count=exact' }),
  });
  if (!res.ok) {
    throw new Error(`Supabase count ${table} échoué (${res.status})`);
  }
  const contentRange = res.headers.get('content-range') || '*/0';
  const total = contentRange.split('/')[1];
  return Number(total || 0);
}

export async function supabaseUploadObject(
  objectPath: string,
  data: Buffer,
  contentType: string
): Promise<{ path: string }> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase non configuré côté serveur.');
  const safePath = objectPath.replace(/^\/+/, '');
  const res = await fetch(`${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${safePath}`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceRoleKey,
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
    body: new Uint8Array(data),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase Storage upload échoué (${res.status}): ${text.slice(0, 400)}`);
  }
  return { path: safePath };
}

export async function supabaseCreateSignedUrl(objectPath: string, expiresInSeconds = 300): Promise<string> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase non configuré côté serveur.');
  const safePath = objectPath.replace(/^\/+/, '');
  const res = await fetch(`${cfg.url}/storage/v1/object/sign/${encodeURIComponent(cfg.bucket)}/${safePath}`, {
    method: 'POST',
    headers: makeHeaders(cfg),
    body: JSON.stringify({ expiresIn: expiresInSeconds }),
  });
  if (!res.ok) {
    throw new Error(`Supabase signed URL échouée (${res.status})`);
  }
  const body = (await res.json()) as { signedURL?: string };
  if (!body.signedURL) throw new Error('URL signée absente.');
  return body.signedURL.startsWith('http') ? body.signedURL : `${cfg.url}/storage/v1${body.signedURL}`;
}
