import type { Env } from '../types';

export async function challengeError(env: Env, token: unknown, ip: string) {
  if (!env.TURNSTILE_SECRET_KEY) return null;
  if (!env.TURNSTILE_SITE_KEY && !token) return 'captcha_unavailable';
  return await verifyTurnstile(env.TURNSTILE_SECRET_KEY, typeof token === 'string' ? token : '', ip)
    ? null : 'captcha_failed';
}

/** Cloudflare Turnstile siteverify 校验 */
export async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token) return false;
  const body = new FormData();
  body.set('secret', secret);
  body.set('response', token);
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
