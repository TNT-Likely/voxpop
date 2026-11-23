import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Env, PollRow } from '../types';
import { hmacHex } from './util';

type OwnerContext = Context<{ Bindings: Env }>;
const BROWSER_COOKIE = '__Host-vp_creator';
const ACCESS_COOKIE = '__Secure-vp_manager';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

export function ensureCreatorBrowser(c: OwnerContext) {
  if (uuid.test(getCookie(c, BROWSER_COOKIE) ?? '')) return;
  setCookie(c, BROWSER_COOKIE, crypto.randomUUID(), {
    path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 365 * 86400,
  });
}

export async function creatorBrowserHash(c: OwnerContext) {
  const key = getCookie(c, BROWSER_COOKIE) ?? '';
  return c.env.SERVER_SALT && uuid.test(key)
    ? hmacHex(c.env.SERVER_SALT, 'creator-browser|' + key)
    : '';
}

function matchesToken(expected: string, provided: unknown) {
  return typeof provided === 'string' && digest.test(provided) &&
    crypto.subtle.timingSafeEqual(encoder.encode(expected), encoder.encode(provided));
}

export async function isOriginalCreator(c: OwnerContext, poll: PollRow) {
  return !!poll.owner_browser_hash && matchesToken(poll.owner_browser_hash, await creatorBrowserHash(c));
}

function managementToken(c: OwnerContext, poll: PollRow, kind: 'link' | 'session') {
  return hmacHex(c.env.SERVER_SALT, `poll-management|${kind}|${poll.id}|${poll.owner_link_nonce}`);
}

export function managementLinkToken(c: OwnerContext, poll: PollRow) {
  return managementToken(c, poll, 'link');
}

export async function hasManagementAccess(c: OwnerContext, poll: PollRow) {
  if (!poll.owner_link_nonce || !c.env.SERVER_SALT) return false;
  if (await isOriginalCreator(c, poll)) return true;
  const cookie = getCookie(c, ACCESS_COOKIE);
  return !!cookie && matchesToken(await managementToken(c, poll, 'session'), cookie);
}

export async function unlockManagement(c: OwnerContext, poll: PollRow, token: unknown) {
  if (!poll.owner_link_nonce || !c.env.SERVER_SALT || typeof token !== 'string' || !digest.test(token)) return false;
  if (!matchesToken(await managementLinkToken(c, poll), token)) return false;
  await setManagementSession(c, poll);
  return true;
}

export async function setManagementSession(c: OwnerContext, poll: PollRow) {
  setCookie(c, ACCESS_COOKIE, await managementToken(c, poll, 'session'), {
    path: '/manage/' + poll.id, secure: true, httpOnly: true, sameSite: 'Strict', maxAge: 30 * 86400,
  });
}
