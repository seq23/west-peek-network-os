/** A signed-in partner's own Gmail: the access token from their stored sign-in, and one send. */
import { readTab, type RuntimeEnv } from './sheets';
import { decryptTokenPayload, type TokenEnv } from './tokens';

export type GmailEnv = RuntimeEnv & TokenEnv & { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string };
export type SendGuard = { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
type Payload = { access_token?: string; refresh_token?: string; scope?: string };
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export async function gmailAccess(env: GmailEnv, user: string): Promise<{ ok: true; accessToken: string } | { ok: false; error: string; status: number }> {
  const no = (error: string, status = 409) => ({ ok: false as const, error, status });
  const rows = (await readTab(env, 'oauth_tokens')).filter((row) => row.provider === 'google' && row.status === 'active' && String(row.user_email).toLowerCase() === user.toLowerCase() && String(row.scope).split(' ').includes(SEND_SCOPE));
  const token = rows.at(-1);
  if (!token) return no('Connect your own Gmail account again to grant in-app sending.');
  const payload = await decryptTokenPayload<Payload>(env, String(token.encrypted_payload), String(token.encryption_iv));
  if (!String(payload.scope || token.scope).split(' ').includes(SEND_SCOPE)) return no('Gmail send permission is missing. Reconnect Gmail.');
  let accessToken = payload.access_token || '';
  if (payload.refresh_token) {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return no('Gmail token refresh is not configured.', 503);
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: payload.refresh_token, grant_type: 'refresh_token' }) });
    if (!response.ok) return no('Could not refresh Gmail authorization. Reconnect Gmail.');
    accessToken = (await response.json() as Payload).access_token || '';
  }
  return accessToken ? { ok: true, accessToken } : no('Gmail access is unavailable. Reconnect Gmail.');
}

function encode(raw: string) {
  let binary = '';
  for (const byte of new TextEncoder().encode(raw)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(raw: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** One plain-text message. Throws unless Gmail answered with a message id. */
export async function gmailSend(accessToken: string, mail: { from: string; to: string[]; subject: string; messageId: string; body: string }) {
  const raw = ['From: ' + mail.from, 'To: ' + mail.to.join(', '), 'Subject: ' + mail.subject, 'Message-ID: ' + mail.messageId, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', mail.body.replace(/\r?\n/g, '\r\n')].join('\r\n');
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw: encode(raw) }) });
  if (!response.ok) throw new Error(`Gmail returned ${response.status}`);
  const result = await response.json() as { id?: string; threadId?: string };
  if (!result.id) throw new Error('Gmail did not return a message identifier');
  return result;
}
