import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Env } from '../types';
import { detectLocale, type Locale } from './i18n';

export function localeOf(c: Context<{ Bindings: Env }>, remember = true): Locale {
  const explicit = c.req.query('lang');
  const locale = detectLocale(explicit, getCookie(c, 'vp_lang'), c.req.header('Accept-Language'));
  if (remember && (explicit === 'en' || explicit === 'zh') && getCookie(c, 'vp_lang') !== locale) {
    setCookie(c, 'vp_lang', locale, { path: '/', maxAge: 31536000, sameSite: 'Lax', secure: true });
  }
  return locale;
}

export function localPath(path: string, locale: Locale) {
  const url = new URL(path, 'https://voxpop.local');
  url.searchParams.set('lang', locale);
  return url.pathname + url.search + url.hash;
}
