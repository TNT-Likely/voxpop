import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppSource, Env } from '../types';
import { clampInt, creationId, hmacHex, isAppTag, isClosed, isMetricKey, isMetricValue } from '../lib/util';
import {
  buildResults, countRecentByCreator, createPoll, getOptionsByQuestionIds, getPoll, getQuestions,
  hasResponded, insertEvent, listForAppFeed, recordAppPollFetch, respondToPoll,
  type AppBackfillDay, type AppClientStats,
} from '../lib/db';
import { ensureVid, voterHash } from '../lib/identity';
import { challengeError } from '../lib/turnstile';
import { validateAnswers } from '../lib/validate';
import { parsePollInput, PUBLIC_DAILY_LIMIT } from '../lib/parse';
import { localeOf, localPath } from '../lib/locale';
import { pick } from '../lib/db';
import { creatorBrowserHash } from '../lib/owner';

export const api = new Hono<{ Bindings: Env }>();
const uuid = (v: unknown) => typeof v === 'string' && /^[a-f0-9-]{36}$/i.test(v) ? v : '';
const dimension = (value: unknown, choices: string[]) => typeof value === 'string' && choices.includes(value) ? value : '';
const browsers = ['Safari','Chrome','Firefox','Edge','Opera','IE','Other'];
const systems = ['Android','iOS','Windows','macOS','Linux','Other'];
const unknownAppSource: AppSource = { app: '', channel: '' };

function readAppSource(raw: unknown, allowedKeys = ''): AppSource {
  if (!raw || typeof raw !== 'object') return unknownAppSource;
  const { src, app, channel } = raw as Record<string, unknown>;
  if (src !== 'app') return unknownAppSource;
  const keys = allowedKeys.split(',').map(key => key.trim());
  return {
    app: keys.includes('app') && isAppTag(app) ? app : '',
    channel: keys.includes('channel') && isAppTag(channel) ? channel : '',
  };
}

api.get('/api/health', (c) =>
  c.json({ ok: true, name: 'voxpop', version: '0.2.0', ts: Date.now() })
);

// 公开结果 JSON（按结果可见策略放行；供官网等外部消费，带 CORS）
api.get('/api/polls/:id/results', async (c) => {
  const poll = await getPoll(c.env.DB, c.req.param('id'));
  if (!poll || poll.status === 'draft') return c.json({ error: 'poll_not_found' }, 404);
  const closed = isClosed(poll);
  const locale = localeOf(c, false);
  const cacheKey = new Request(new URL(localPath(c.req.path, locale), c.req.url));
  // 实时可见或已截止的策略下结果对所有人相同 → 可安全共享缓存
  const cacheable = poll.result_policy === 'always' || closed;
  const cache = caches.default;
  if (cacheable) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const res = new Response(hit.body, hit);
        res.headers.set('X-Cache', 'HIT');
        res.headers.set('Vary', 'Cookie, Accept-Language');
        if(c.req.query('lang')!==locale)res.headers.set('Cache-Control','private, no-store');
        return res;
      }
    } catch {
      // 缓存不可用时直查
    }
  }
  let allowed = false;
  if (poll.result_policy === 'always' || closed) {
    allowed = true;
  } else if (poll.result_policy === 'after_vote') {
    const vid = getCookie(c, 'vp_vid');
    const ip = c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
    const ua = c.req.header('User-Agent') ?? '';
    allowed = await hasResponded(c.env.DB, poll.id, await voterHash(c.env, poll, vid ?? '', ip, ua));
  }
  if (!allowed) return c.json({ error: 'results_hidden' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  const res = c.json(await buildResults(c.env.DB, poll, false, locale), {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheable && c.req.query('lang') === locale ? 'public, max-age=60' : 'private, no-store',
      'Vary': 'Cookie, Accept-Language',
    },
  });
  if (cacheable) {
    try {
      const shared = new Response(res.clone().body, res);
      shared.headers.set('Cache-Control','public, max-age=60');
      shared.headers.delete('Vary');
      c.executionCtx.waitUntil(cache.put(cacheKey, shared));
    } catch {
      // 缓存写入失败不影响响应
    }
  }
  return res;
});

// 提交答卷：四层防重（Turnstile → 身份 → 业务预检 → DB 唯一约束）
api.post('/api/polls/:id/respond', async (c) => {
  const poll = await getPoll(c.env.DB, c.req.param('id'));
  if (!poll || poll.status === 'draft') return c.json({ error: 'poll_not_found' }, 404);
  if (isClosed(poll)) return c.json({ error: 'poll_closed' }, 403);

  const ip = c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
  if (c.env.RL) {
    try {
      const rl = await c.env.RL.limit({ key: 'respond:' + ip });
      if (!rl.success) return c.json({ error: 'too_many_requests' }, 429);
    } catch {
      // 限流不可用时放行（仍有 DB 唯一约束兜底）
    }
  }

  const body = await c.req.json<{
    answers?: unknown; dims?: unknown; turnstileToken?: unknown; sessionId?: unknown; lang?: unknown;
    source?: unknown;
  }>().catch(() => null);
  if (!body) return c.json({ error: 'bad_request' }, 400);

  const challenge = await challengeError(c.env, body.turnstileToken, ip);
  if (challenge) return c.json({ error: challenge }, challenge === 'captcha_unavailable' ? 503 : 400);

  const questions = await getQuestions(c.env.DB, poll.id);
  const optionsMap = await getOptionsByQuestionIds(c.env.DB, questions.map((q) => q.id));
  const parsed = validateAnswers(questions, optionsMap, body.answers);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);

  // 防重身份只认请求自带的 Cookie；ensureVid 负责为后续访问签发
  const cookieVid = getCookie(c, 'vp_vid') ?? '';
  const vid = ensureVid(c);
  const ua = c.req.header('User-Agent') ?? '';
  const vh = await voterHash(c.env, poll, cookieVid, ip, ua);

  const dimsRaw = (body.dims ?? {}) as Record<string, unknown>;
  // 语言维度 = 呈现给用户的问卷语言版本：页面渲染 locale 随提交回传；
  // 缺省回退界面语言 Cookie（不使用浏览器语言——那是访客画像，不是呈现口径）
  const lang = body.lang === 'en' || body.lang === 'zh' ? body.lang : localeOf(c, false);
  const dims = {
    country: c.req.header('CF-IPCountry') ?? '',
    device: ['desktop', 'mobile', 'tablet'].includes(String(dimsRaw.device)) ? String(dimsRaw.device) : '',
    browser: dimension(dimsRaw.browser,browsers),
    os: dimension(dimsRaw.os,systems),
    lang,
  };
  const sessionId = uuid(body.sessionId);

  const source = readAppSource(body.source, poll.extra_keys);
  const result = await respondToPoll(c.env.DB, poll, vh, vid, dims, parsed.answers, sessionId, source);
  if (!result.ok) return c.json({ error: result.reason, receipt: result.receipt }, {
    status: result.reason === 'poll_closed' ? 403 : 409,
    headers: { 'Cache-Control': 'private, no-store' },
  });

  // 结果按策略返回：截止后/投后可见策略在提交成功时都返回，截止后可见策略仅在截止后返回
  const includeResults = poll.result_policy !== 'after_close' || isClosed(poll);
  const results = includeResults ? await buildResults(c.env.DB, poll, false, lang, {questions, optionsMap}) : null;
  return c.json({ ok: true, receipt: result.receipt, results }, {headers: {'Cache-Control':'private, no-store'}});
});

// 埋点上报（仅 pageview；respond 事件由服务端在提交时写入）
api.post('/api/t', async (c) => {
  // 无条件写库接口：限流防刷（超出静默丢弃，不暴露限流信号）
  const tIp = c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
  if (c.env.RL) {
    try {
      const rl = await c.env.RL.limit({ key: 't:' + tIp });
      if (!rl.success) return c.body(null, 204);
    } catch {
      // 限流不可用时放行
    }
  }
  const rate = parseFloat(c.env.SAMPLE_RATE ?? '1');
  if (Number.isFinite(rate) && rate < 1 && Math.random() > rate) return c.body(null, 204);

  const b = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!b || b.type !== 'pageview') return c.body(null, 204);

  const pollIdRaw = typeof b.poll_id === 'string' ? b.poll_id : '';
  const pollId = /^[a-z0-9]{1,16}$/.test(pollIdRaw) ? pollIdRaw : '';

  let extra = '{}';
  let source = unknownAppSource;
  if (pollId) {
    // 自定义维度走问卷白名单
    const poll = await getPoll(c.env.DB, pollId);
    if (poll && poll.extra_keys) {
      source = readAppSource(b.source ?? b.extra, poll.extra_keys);
      const allow = new Set(poll.extra_keys.split(',').map((s) => s.trim()).filter(Boolean));
      const src = (b.extra ?? {}) as Record<string, unknown>;
      const obj: Record<string, string> = Object.create(null);
      for (const [k, v] of Object.entries(src)) {
        if (allow.has(k) && isMetricKey(k) && isMetricValue(v)) obj[k] = v;
      }
      extra = JSON.stringify(obj);
    }
  }

  const ref = typeof b.referrer === 'string' ? b.referrer : '';
  let refHost = '';
  if (ref) {
    try {
      const host = new URL(ref).hostname;
      if (/^[a-z0-9.-]+$/i.test(host) && !/^[0-9.]+$/.test(host)) refHost = host.slice(0,100);
    } catch {
      // 非法 referrer 置空
    }
  }
  const dims = (b.dims ?? {}) as Record<string, unknown>;

  await insertEvent(c.env.DB, {
    type: 'pageview',
    pollId,
    path: typeof b.path === 'string' && /^\/(?:|new|guide|privacy|admin(?:\/(?:new|registry|p\/[a-z0-9]{1,16}))?|(?:embed|p)\/[a-z0-9]{1,16}(?:\/(?:published|results|share))?)$/.test(b.path) ? b.path : '',
    visitorId: uuid(getCookie(c,'vp_vid') || b.visitor_id),
    sessionId: uuid(b.session_id),
    country: c.req.header('CF-IPCountry') ?? '',
    device: ['desktop', 'mobile', 'tablet'].includes(String(dims.device)) ? String(dims.device) : '',
    browser: dimension(dims.browser,browsers),
    os: dimension(dims.os,systems),
    lang: typeof b.lang === 'string' && /^(en|zh)(?:-[a-z]{2,4})?$/i.test(b.lang) ? b.lang : '',
    screen: typeof b.screen === 'string' && /^\d{1,5}x\d{1,5}$/.test(b.screen) ? b.screen : '',
    referrer: refHost,
    extra,
    source,
  });
  return c.body(null, 204);
});

// 自助建票：Turnstile + 每 IP 每日限额 + 默认不收录（unlisted）
api.post('/api/public/polls', async (c) => {
  const ip = c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
  if (c.env.RL) {
    try {
      const rl = await c.env.RL.limit({ key: 'public-create:' + ip });
      if (!rl.success) return c.json({ error: 'too_many_requests' }, 429);
    } catch {
      // 限流不可用时仍有每日限额兜底
    }
  }

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'bad_request' }, 400);
  const managed = body.ownerManagement === true;
  if (managed && c.req.header('Origin') !== new URL(c.req.url).origin)
    return c.json({ error: 'forbidden' }, 403);
  const ownerHash = managed ? await creatorBrowserHash(c) : '';
  if (managed && !ownerHash) return c.json({ error: 'creator_cookies_required' }, 400);
  const creatorHash = await hmacHex(c.env.SERVER_SALT, 'creator|' + ip);
  const retryId=await creationId(c.env.SERVER_SALT,creatorHash,body.requestId);
  if(retryId && await getPoll(c.env.DB,retryId))return c.json({ok:true,id:retryId});

  const challenge = await challengeError(c.env, body.turnstileToken, ip);
  if (challenge) return c.json({ error: challenge }, challenge === 'captcha_unavailable' ? 503 : 400);

  if ((await countRecentByCreator(c.env.DB, creatorHash)) >= PUBLIC_DAILY_LIMIT) {
    return c.json({ error: 'daily_limit' }, 429);
  }

  const parsed = parsePollInput(body, { allowExtraKeys: false });
  if (parsed.error || !parsed.input) return c.json({ error: parsed.error ?? 'bad_request' }, 400);
  parsed.input.visibility = 'unlisted';
  parsed.input.creatorHash = creatorHash;
  parsed.input.apps = '';
  parsed.input.channels = '';

  try {
    const id = await createPoll(c.env.DB, parsed.input, retryId, ownerHash);
    return c.json({ ok: true, id });
  } catch (error) {
    if(retryId && await getPoll(c.env.DB,retryId))return c.json({ok:true,id:retryId});
    if (String(error).includes('public_daily_limit') || await countRecentByCreator(c.env.DB, creatorHash) >= PUBLIC_DAILY_LIMIT) {
      return c.json({ error: 'daily_limit' }, 429);
    }
    throw error;
  }
});

function detectAppOs(channel: string, ua: string): 'iOS' | 'Android' | 'Other' {
  if (channel === 'appstore' || channel === 'ipa') return 'iOS';
  if (channel === 'apk' || channel === 'googleplay') return 'Android';
  if (/iPhone|iPad|iPod|Darwin|CFNetwork/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  return 'Other';
}

function parseAppClientStats(c: { req: { query: (k: string) => string | undefined } }): AppClientStats | undefined {
  const ndRaw = c.req.query('nd');
  const nwRaw = c.req.query('nw');
  const nmRaw = c.req.query('nm');
  const opensRaw = c.req.query('opens');
  const backfillRaw = c.req.query('backfill');
  if (
    ndRaw === undefined &&
    nwRaw === undefined &&
    nmRaw === undefined &&
    opensRaw === undefined &&
    backfillRaw === undefined
  ) {
    return undefined;
  }
  const flag = (v: string | undefined): 0 | 1 => (v === '1' ? 1 : 0);
  const opens = clampInt(opensRaw, 0, 100, 0);
  const backfill: AppBackfillDay[] = [];
  if (backfillRaw) {
    for (const part of backfillRaw.split(',').slice(0, 6)) {
      const m = /^(\d{4}-\d{2}-\d{2}):(\d{1,3}):([01])$/.exec(part.trim());
      if (!m) continue;
      backfill.push({
        day: m[1],
        opens: Math.min(100, Number(m[2])),
        newDay: m[3] === '1' ? 1 : 0,
      });
    }
  }
  return {
    newDay: flag(ndRaw),
    newWeek: flag(nwRaw),
    newMonth: flag(nmRaw),
    opens,
    backfill: backfill.length ? backfill : undefined,
  };
}

// App 发现接口：按 应用×渠道 拉取进行中的投票（供 App 内提示横幅使用）
// app / channel 均为部署方自定义标签（BeeCount 预设渠道：appstore / ipa / apk / googleplay）
// 启用 APP_METRICS_ENABLED 后，方案 B 用本地周期标记（nd/nw/nm/opens/backfill）做匿名聚合；
// 旧版客户端未带参数时自动回退至按日轮换 HMAC 估算日活，保持向后兼容。
api.get('/api/app/polls', async (c) => {
  const app = (c.req.query('app') ?? '').trim().toLowerCase();
  const channel = (c.req.query('channel') ?? '').trim().toLowerCase();
  if ((app && !isAppTag(app)) || (channel && !isAppTag(channel))) {
    return c.json({ error: 'bad_request' }, 400);
  }
  const limit = clampInt(c.req.query('limit'), 1, 50, 10);
  const offset = clampInt(c.req.query('offset'), 0, 100000, 0);
  const rows = await listForAppFeed(c.env.DB, app, channel, limit, offset);
  if (c.env.APP_METRICS_ENABLED === 'true' && app && offset === 0) {
    const day = new Date().toISOString().slice(0, 10);
    const ua = c.req.header('User-Agent') ?? '';
    const os = detectAppOs(channel, ua);
    const clientStats = parseAppClientStats(c);
    const record = (async () => {
      if (clientStats) {
        await recordAppPollFetch(c.env.DB, { day, app, channel, os, clientStats });
      } else {
        const ip = c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
        const dayHash = await hmacHex(c.env.SERVER_SALT || 'voxpop', `app-day|${day}|${app}|${channel}|${ip}|${ua}`);
        await recordAppPollFetch(c.env.DB, { day, app, channel, os, dayHash });
      }
    })().catch(() => {});
    try {
      c.executionCtx.waitUntil(record);
    } catch {
      await record;
    }
  }
  const locale = localeOf(c, false);
  const origin = new URL(c.req.url).origin;
  const polls = rows.map((p) => {
    const suffix = (base: string, extra = '') => {
      let u = `${origin}${base}/${p.id}?src=app&lang=${locale}${extra}`;
      if (app) u += '&app=' + encodeURIComponent(app);
      if (channel) u += '&channel=' + encodeURIComponent(channel);
      if (p.accent) u += '&accent=' + p.accent.replace('#', '');
      return u;
    };
    return {
      id: p.id,
      title: pick(locale, p.title, p.title_en),
      description: pick(locale, p.description, p.description_en),
      url: suffix('/p'),
      embedUrl: suffix('/embed', '&chrome=app'),
      targeted: Boolean(p.targeted),
      closeAt: p.close_at ?? undefined,
      accent: p.accent || undefined,
    };
  });
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Cache-Control', 'private, no-store');
  c.header('Vary', 'Accept-Language, Cookie');
  return c.json({ app: app || undefined, channel: channel || undefined, polls });
});
