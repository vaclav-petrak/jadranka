// Signed, expiring tokens for links in emails (host approve/deny, QR images).
// Format: base64url(JSON payload) + '.' + base64url(HMAC-SHA256(payload)).

export interface LinkPayload {
  id: number;      // reservation id
  a: string;       // action: 'approve' | 'deny' | 'qr'
  exp: number;     // unix seconds
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function key(secret: string) {
  if (!secret) throw new Error('LINK_SECRET is not set');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signLink(secret: string, payload: LinkPayload): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyLink(secret: string, token: string, now = Date.now()): Promise<LinkPayload | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as LinkPayload;
    if (typeof p.id !== 'number' || typeof p.a !== 'string' || p.exp * 1000 < now) return null;
    return p;
  } catch {
    return null;
  }
}

export const DAYS = 86_400;
export const expIn = (days: number, now = Date.now()) => Math.floor(now / 1000) + days * DAYS;
