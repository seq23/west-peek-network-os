/**
 * The public event form (/e/<slug>) takes a post from anyone on the internet, so before anything is
 * written it must prove a real browser is posting (Cloudflare Turnstile, checked server side, once its
 * two keys are set; until then the limits and the review queue alone guard it) and
 * stay under per-IP and per-day limits kept in a Cloudflare KV namespace.
 *
 * Every part FAILS CLOSED, the same as west-peek-pitch-lab's lead guard (its PR 19): a missing secret,
 * a missing KV binding, a Cloudflare that cannot be reached or a counter that cannot be read or
 * written ends in a refusal with a named stop, never in a write. The form is closed until it is set up.
 *
 * Setup (RUNBOOK.md, "Public event form guard"): TURNSTILE_SECRET_KEY (secret), TURNSTILE_SITE_KEY
 * (plain variable) and a KV namespace bound as EVENT_FORM_LIMITS.
 */

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}
export interface EventFormGuardEnv {
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  EVENT_FORM_LIMITS?: KvLike;
}

/**
 * An event can be a room of people on one venue wifi scanning one QR code, so the per-IP numbers are
 * generous: they stop a loop, not a crowd. Turnstile is the real gate; these bound what gets past it.
 */
export const EVENT_FORM_LIMITS_POLICY = { perIpPerHour: 20, perIpPerDay: 60, perDay: 1000 } as const;

export const STOP_NOT_CONFIGURED = 'EVENT_FORM_GUARD_NOT_CONFIGURED';
export const STOP_LIMITS_UNAVAILABLE = 'EVENT_FORM_LIMITS_UNAVAILABLE';
export const STOP_TURNSTILE_UNAVAILABLE = 'EVENT_FORM_TURNSTILE_UNAVAILABLE';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function text(value: unknown) { return String(value ?? '').trim(); }

export function clientIp(request: Request) { return request.headers.get('cf-connecting-ip') || 'unknown'; }

function kvBound(env: EventFormGuardEnv) {
  const kv = env?.EVENT_FORM_LIMITS;
  return Boolean(kv) && typeof kv!.get === 'function' && typeof kv!.put === 'function';
}

/**
 * Turnstile switches on when its two keys are set. Both set = enforced; both unset = the form runs on
 * the KV limits and the existing-email review queue alone (a named warning is logged, no widget); one
 * set without the other is a misconfiguration and closes the form.
 */
export const WARN_TURNSTILE_NOT_CONFIGURED = 'TURNSTILE_NOT_CONFIGURED';
export function turnstileEnabled(env: EventFormGuardEnv) {
  return Boolean(text(env?.TURNSTILE_SECRET_KEY)) && Boolean(text(env?.TURNSTILE_SITE_KEY));
}

/** What is missing, by name, so the log line and the runbook say exactly what to set. Empty = ready. */
export function missingGuardConfig(env: EventFormGuardEnv): string[] {
  const missing: string[] = [];
  const secret = Boolean(text(env?.TURNSTILE_SECRET_KEY));
  const site = Boolean(text(env?.TURNSTILE_SITE_KEY));
  if (secret && !site) missing.push('TURNSTILE_SITE_KEY');
  if (site && !secret) missing.push('TURNSTILE_SECRET_KEY');
  if (!kvBound(env)) missing.push('EVENT_FORM_LIMITS');
  return missing;
}

export type TurnstileResult = 'passed' | 'failed' | 'unavailable';

/** `failed` = the visitor did not pass (or sent no token); `unavailable` = Cloudflare could not say. */
export async function verifyTurnstile(env: EventFormGuardEnv, token: unknown, request: Request, fetchImpl: typeof fetch = fetch): Promise<TurnstileResult> {
  const secret = text(env?.TURNSTILE_SECRET_KEY);
  if (!secret) return 'unavailable';
  const response = text(token);
  if (!response || response.length > 2048) return 'failed';
  try {
    const form = new URLSearchParams({ secret, response, remoteip: clientIp(request) });
    const reply = await fetchImpl(SITEVERIFY, { method: 'POST', body: form });
    if (!reply.ok) return 'unavailable';
    const data = await reply.json() as { success?: unknown };
    return data?.success === true ? 'passed' : 'failed';
  } catch {
    return 'unavailable';
  }
}

async function ipKey(request: Request) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clientIp(request)));
  return Array.from(new Uint8Array(digest)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type LimitResult = 'counted' | 'limited' | 'unavailable';

/**
 * Counts this submission against the per-IP hour, per-IP day and whole-form day limits. Nothing is
 * counted when any limit is already reached. The IP is hashed before it reaches the KV key. KV is
 * read-then-write, not atomic: a burst can overshoot a limit by a few, and Turnstile bounds the rest.
 */
export async function countSubmission(env: EventFormGuardEnv, request: Request, nowMs = Date.now()): Promise<LimitResult> {
  if (!kvBound(env)) return 'unavailable';
  const kv = env.EVENT_FORM_LIMITS as KvLike;
  const hour = Math.floor(nowMs / 3_600_000);
  const day = new Date(nowMs).toISOString().slice(0, 10);
  try {
    const ip = await ipKey(request);
    const checks: Array<[string, number, number]> = [
      [`evt:ip:h:${ip}:${hour}`, EVENT_FORM_LIMITS_POLICY.perIpPerHour, 3600],
      [`evt:ip:d:${ip}:${day}`, EVENT_FORM_LIMITS_POLICY.perIpPerDay, 86_400],
      [`evt:all:d:${day}`, EVENT_FORM_LIMITS_POLICY.perDay, 86_400]
    ];
    const counts: Array<[string, number, number]> = [];
    for (const [key, limit, ttl] of checks) {
      const count = Number(await kv.get(key)) || 0;
      if (count >= limit) return 'limited';
      counts.push([key, count, ttl]);
    }
    for (const [key, count, ttl] of counts) await kv.put(key, String(count + 1), { expirationTtl: Math.max(60, ttl) });
    return 'counted';
  } catch {
    return 'unavailable';
  }
}
