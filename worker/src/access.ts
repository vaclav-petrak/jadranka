// Back-office authentication via Cloudflare Access: Access sits in front of /admin
// and /api/admin and adds a signed JWT; we verify it again here (defence in depth).
import type { Env } from './env';
import { isDev } from './env';

interface Jwk extends JsonWebKey { kid: string }
let keyCache: { domain: string; at: number; keys: Jwk[] } | null = null;

const b64urlDecode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function accessKeys(domain: string): Promise<Jwk[]> {
  if (keyCache && keyCache.domain === domain && Date.now() - keyCache.at < 3_600_000) return keyCache.keys;
  const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
  const { keys } = await res.json<{ keys: Jwk[] }>();
  keyCache = { domain, at: Date.now(), keys };
  return keys;
}

/** Returns the signed-in email, or null when the request is not authenticated. */
export async function adminIdentity(env: Env, req: Request): Promise<string | null> {
  if (isDev(env)) return 'dev@localhost';
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;   // fail closed
  const token = req.headers.get('Cf-Access-Jwt-Assertion')
    ?? req.headers.get('Cookie')?.match(/CF_Authorization=([^;]+)/)?.[1];
  if (!token) return null;
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
    const jwk = (await accessKeys(env.ACCESS_TEAM_DOMAIN)).find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
    const aud: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!ok || !aud.includes(env.ACCESS_AUD) || payload.exp * 1000 < Date.now()) return null;
    return payload.email ?? 'admin';
  } catch {
    return null;
  }
}
