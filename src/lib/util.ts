/** HTML 转义 */
export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

/** 内嵌 <script type="application/json"> 的 JSON（防 </script> 逃逸） */
export function jsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

const ID_ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';

/** 生成不含易混淆字符的短 ID */
export function genId(len = 8): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ID_ALPHA[b % ID_ALPHA.length];
  return out;
}

export async function hmacHex(salt: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

// The date inputs support four-digit ISO calendar years.
export const MAX_DATE_SECONDS = 253402300799;

/** Retried publish requests from the same creator address the same poll. */
export async function creationId(salt: string, scope: string, key: unknown) {
  if (typeof key !== 'string' || !/^[0-9a-f-]{36}$/i.test(key)) return undefined;
  return (await hmacHex(salt, 'create|' + scope + '|' + key)).slice(0, 16);
}

/** 自定义维度值清洗：字母数字与-_，最长 24 */
const DIM_RE = /^[A-Za-z0-9_-]{1,24}$/;
export function cleanDim(v: unknown): string {
  return typeof v === 'string' && DIM_RE.test(v) ? v : '';
}

/** Only short, non-personal categories belong in analytics or source reports. */
export function isMetricKey(key: string): boolean {
  return /^[a-z0-9_]{1,32}$/.test(key) &&
    !/email|phone|password|token|secret|identity|user.?id|^ip$|^ua$|^(__proto__|constructor|prototype)$/i.test(key);
}

export function isMetricValue(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]{0,31}$/i.test(value) &&
    !/^(?:\d{1,3}\.){3}\d{1,3}$|^\d{7,}$/.test(value);
}

export function isAppTag(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_-]{1,32}$/.test(value);
}

export function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? Math.floor(v) : parseInt(String(v ?? ''), 10);
  if (Number.isNaN(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

export interface ParsedOption { label: string; depth: number }

/** 解析缩进选项行：每行一个选项，两个空格表示下一级（级联题用） */
export function parseOptionLines(text: string): ParsedOption[] {
  return text
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim().length > 0)
    .map((l) => {
      const m = l.match(/^((?: {2})*)(.*)$/);
      return { label: (m ? m[2] : l).trim(), depth: m ? Math.floor(m[1].length / 2) : 0 };
    });
}

export function fmtDate(sec: number | null, locale?: string, short = false): string {
  if (!sec || !Number.isSafeInteger(sec) || Math.abs(sec) > MAX_DATE_SECONDS) return '-';
  const d = new Date(sec * 1000);
  if (locale) return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    year: short ? undefined : 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(d);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 问卷是否已不可提交：显式截止或到达截止时间（惰性判断） */
export function isClosed(p: { status: string; close_at: number | null }): boolean {
  return p.status === 'closed' || (!!p.close_at && p.close_at <= nowSec());
}

/** UTC 日界起点（unix 秒），offsetDays 负数表示往前推 */
export function utcDayStartSec(offsetDays = 0): number {
  const now = Math.floor(Date.now() / 1000);
  return now - (now % 86400) + offsetDays * 86400;
}

export const APP_ACTIVITY_BACKFILL_DAYS = 7;

/** 校验 YYYY-MM-DD 合法日期字符串 */
export function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** UTC 日期对应的 ISO-8601 自然周标识（如 2026-W49） */
export function isoWeekKey(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  const dow = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dow); // shift to Thursday of the same ISO week
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** 给定当前 UTC 日期，返回最近 N 个自然周（含本周，升序） */
export function recentIsoWeeks(todayDay: string, count: number): string[] {
  const baseMs = Date.parse(todayDay + 'T00:00:00Z');
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(baseMs - i * 7 * 86400000).toISOString().slice(0, 10);
    const key = isoWeekKey(d);
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** 给定当前 UTC 日期，返回最近 N 个自然月（含本月，升序，YYYY-MM） */
export function recentUtcMonths(todayDay: string, count: number): string[] {
  const y = Number(todayDay.slice(0, 4));
  const m = Number(todayDay.slice(5, 7)) - 1;
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
