import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env, PollRow } from '../types';
import { creationId, hmacHex, isAppTag, isMetricKey, MAX_DATE_SECONDS, nowSec } from '../lib/util';
import { layout, notFoundBody, words } from '../lib/html';
import { t, type Locale } from '../lib/i18n';
import { localPath, localeOf } from '../lib/locale';
import { parsePollInput } from '../lib/parse';
import { runDailyRollup } from '../lib/cron';
import { getResultFilterChoices, readResultFilters } from '../lib/result-filters';
import {
  addRegistry, adminListPolls, buildResults, createPoll, dashboardStats, deleteAppActivityAnchor, deletePoll, deleteRegistry,
  exportAppRatioCsv, exportClientActivityCsv, exportPoll, exportPollCsv, getAppRatioReport, getAppSourceCounts, getBreakdown,
  getClientActivityReport, getCrossAnalysis, getDailySeries, getOptionsByQuestionIds,
  getPoll, getPollPageviews, getQuestions, listRegistry, pick, saveAppActivityAnchor, setPollStatus, setPollVisibility,
  type AppBucketFilter, type AppMetricsMode,
} from '../lib/db';
import { curPath, editorPage } from './pages';
import { dashboardHtml, dateValue, detailHtml, loginFormRaw, registryHtml, reportPath, settingsHtml, tags, url, type ReportTab } from './admin-views';
import { appClientActivityHtml, appRatioHtml } from './admin-apps-views';
import { audienceHtml, distributionHtml, resultsHtml } from './admin-report';

type AdminEnv = { Bindings: Env };
type AdminContext = Context<AdminEnv>;
export const admin = new Hono<AdminEnv>();
const assets = '<link rel="stylesheet" href="/assets/workspace.css"><script defer src="/assets/admin-results.js"></script>';
const isKind = (s: string): s is 'app' | 'channel' => s === 'app' || s === 'channel';

async function makeAdminToken(salt: string) {
  const exp = nowSec() + 7 * 86400;
  return exp + '.' + await hmacHex(salt, 'admin|' + exp);
}
async function isAdmin(c: AdminContext) {
  const tok = getCookie(c, 'vp_admin');
  if (!tok || !c.env.SERVER_SALT) return false;
  const match = /^(\d{1,12})\.([a-f0-9]{64})$/.exec(tok);
  if (!match || Number(match[1]) <= nowSec()) return false;
  return match[2] === await hmacHex(c.env.SERVER_SALT, 'admin|' + match[1]);
}

// Only navigate back to GET destinations owned by the workspace.
function destination(c: AdminContext, value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/admin') || value.length > 2048) return '/admin';
  const u = new URL(value, c.req.url);
  if (u.origin !== new URL(c.req.url).origin || !/^\/admin(?:\/(?:new|registry|apps|p\/[a-zA-Z0-9_-]{1,64}))?$/.test(u.pathname)) return '/admin';
  u.searchParams.delete('next');
  return u.pathname + u.search;
}

admin.use('*', async (c, next) => {
  if (!(c.req.path === '/admin' || c.req.path.startsWith('/admin/') || c.req.path.startsWith('/api/admin/'))) return next();
  c.header('Cache-Control', 'private, no-store');
  if (c.req.method === 'POST') {
    const origin = c.req.header('Origin');
    if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site') return c.json({ error: 'forbidden' }, 403);
  }
  if (c.req.path === '/admin/login' || c.req.path === '/admin/logout') return next();
  if ((c.req.path === '/admin' && c.req.method === 'GET') || await isAdmin(c)) return next();
  if (c.req.method === 'GET' && !c.req.path.endsWith('/export') && c.req.path.startsWith('/admin/')) {
    return c.redirect(localPath('/admin?next=' + encodeURIComponent(curPath(c)), localeOf(c)));
  }
  return c.json({ error: 'unauthorized' }, 401);
});

const registry = async (db: D1Database, loc: Locale) => {
  const [apps, channels] = await Promise.all([listRegistry(db, 'app'), listRegistry(db, 'channel')]);
  // Translate only the original seeded labels. Names supplied by a deployment keep their wording.
  const names: Record<string, string> = { 'APK（直装）': 'APK (direct install)', 'IPA（自签）': 'IPA (self-signed)' };
  return { apps, channels: loc === 'zh' ? channels : channels.map(x => ({ ...x, name: Object.hasOwn(names, x.name) ? names[x.name] : x.name })) };
};
function missing(c: AdminContext) {
  const loc = localeOf(c);
  return c.html(layout({ title: '404 · VoxPop', body: notFoundBody(loc), locale: loc, path: curPath(c) }), 404);
}
function login(c: AdminContext, error: string, next: string, code: 200 | 401 | 429 = 200) {
  const loc = localeOf(c), title = words(loc)('管理工作台', 'Workspace');
  const path = next === '/admin' ? '/admin' : '/admin?next=' + encodeURIComponent(next);
  return c.html(layout({ title: title + ' · VoxPop', body: loginFormRaw(loc, error, next), locale: loc, path, width: 'narrow', head: assets }), code);
}
function redirect(c: AdminContext, path: string, notice?: string) {
  const u = new URL(path, c.req.url);
  if (notice) u.searchParams.set('notice', notice);
  return c.redirect(localPath(u.pathname + u.search, localeOf(c)), 303);
}

admin.get('/admin', async c => {
  if (!await isAdmin(c)) return login(c, '', destination(c, c.req.query('next')));
  const loc = localeOf(c), l = words(loc), db = c.env.DB;
  const q = c.req.query();
  const page = Number(q.page);
  const filters = {
    search: (q.search || '').trim().slice(0, 100),
    status: ['open', 'closed', 'expired'].includes(q.status) ? q.status : '',
    visibility: ['listed', 'unlisted'].includes(q.visibility) ? q.visibility : '',
    app: isAppTag(q.app) ? q.app : '', channel: isAppTag(q.channel) ? q.channel : '',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
  const [result, stats, lists] = await Promise.all([adminListPolls(db, filters), dashboardStats(db), registry(db, loc)]);
  return c.html(layout({ title: l('管理工作台', 'Workspace') + ' · VoxPop', body: dashboardHtml(loc, filters, result, stats, lists, q.notice), locale: loc, path: curPath(c), head: assets }));
});

admin.post('/admin/login', async c => {
  const form = await c.req.parseBody(), loc = localeOf(c), target = destination(c, form.next);
  if (c.env.RL_LOGIN) {
    try {
      const rl = await c.env.RL_LOGIN.limit({ key: 'login:' + (c.req.header('CF-Connecting-IP') || '0.0.0.0') });
      if (!rl.success) return login(c, t(loc, 'tooManyRequests'), target, 429);
    } catch { /* Keep the existing login fallback when the rate limiter is unavailable. */ }
  }
  if (!c.env.SERVER_SALT || !c.env.ADMIN_KEY || form.password !== c.env.ADMIN_KEY) return login(c, t(loc, 'wrongKey'), target, 401);
  setCookie(c, 'vp_admin', await makeAdminToken(c.env.SERVER_SALT), { path: '/', maxAge: 7 * 86400, httpOnly: true, sameSite: 'Strict', secure: true });
  return redirect(c, target);
});
admin.post('/admin/logout', c => { deleteCookie(c, 'vp_admin', { path: '/' }); return redirect(c, '/admin'); });

async function duplicate(db: D1Database, p: PollRow) {
  const qs = await getQuestions(db, p.id);
  const options = await getOptionsByQuestionIds(db, qs.map(q => q.id));
  const pair = (zh: string, en: string) => ({ zh, en });
  return {
    template: 'blank', title: pair(p.title.slice(0, 75) + '（副本）', p.title_en ? p.title_en.slice(0, 73) + ' (copy)' : ''),
    description: pair(p.description, p.description_en),
    questions: qs.map(q => ({
      id: q.id, type: q.type, title: pair(q.title, q.title_en), required: !!q.required,
      maxChoices: q.max_choices || 2, maxLen: q.max_len || 200,
      options: (options.get(q.id) || []).map(o => ({ id: o.id, label: pair(o.label, o.label_en), parentId: o.parent_id || '' })),
    })),
    policy: p.result_policy, close: '', accent: p.accent || '#f8c91c', listed: false,
    apps: tags(p.apps), channels: tags(p.channels), keys: p.extra_keys,
  };
}
admin.get('/admin/new', async c => {
  const loc = localeOf(c), id = c.req.query('copy'), db = c.env.DB;
  const [lists, poll] = await Promise.all([registry(db, loc), id ? getPoll(db, id) : null]);
  if (id && !poll) return missing(c);
  return editorPage(c, loc, lists, poll ? await duplicate(db, poll) : undefined);
});

admin.post('/api/admin/polls', async c => {
  const raw = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return c.json({ error: 'bad_request' }, 400);
  const db = c.env.DB, id = await creationId(c.env.SERVER_SALT, 'admin', raw.requestId);
  if (id && await getPoll(db, id)) return c.json({ ok: true, id });
  const parsed = parsePollInput(raw, { allowExtraKeys: true });
  if (!parsed.input || parsed.error) return c.json({ error: parsed.error || 'bad_request' }, 400);
  parsed.input.creatorHash = '';
  try {
    return c.json({ ok: true, id: await createPoll(db, parsed.input, id) });
  } catch (e) {
    if (id && await getPoll(db, id)) return c.json({ ok: true, id });
    throw e;
  }
});

function appActivityParams(q: Record<string, string | undefined>) {
  const mode: AppMetricsMode = q.mode === 'activity' ? 'activity' : 'ratio';
  const app = isAppTag(q.app) ? q.app : '';
  const channel = isAppTag(q.channel) ? q.channel : '';
  const os = q.os && ['iOS', 'Android', 'Other'].includes(q.os) ? q.os : '';
  const days = q.days === '90' ? 90 : q.days === '30' ? 30 : q.days === '14' ? 14 : 7;
  const bucket: AppBucketFilter = q.bucket === 'all' ? 'all' : 'clean';
  return { mode, app, channel, os, days, bucket };
}

function appActivityReturnPath(params: ReturnType<typeof appActivityParams>) {
  const p = new URLSearchParams();
  if (params.mode === 'activity') p.set('mode', 'activity');
  if (params.app) p.set('app', params.app);
  if (params.os) p.set('os', params.os);
  if (params.channel) p.set('channel', params.channel);
  if (params.days !== 7) p.set('days', String(params.days));
  if (params.mode === 'ratio' && params.bucket === 'all') p.set('bucket', 'all');
  const qs = p.toString();
  return '/admin/apps' + (qs ? '?' + qs : '');
}

function parseAnchorCount(raw: unknown): number | null {
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (!s) return 0;
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000 ? n : null;
}

function parseOptInPct(raw: unknown): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return 100;
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
}

admin.get('/admin/apps', async c => {
  const loc = localeOf(c), params = appActivityParams(c.req.query());
  const reg = await registry(c.env.DB, loc);
  if (params.mode === 'activity') {
    const report = await getClientActivityReport(c.env.DB, { ...params, locale: loc });
    return c.html(layout({
      title: words(loc)('应用活度', 'App activity') + ' · VoxPop',
      body: appClientActivityHtml(loc, report, reg, params, c.req.query('notice')),
      locale: loc,
      path: curPath(c),
      head: assets,
    }));
  }
  const report = await getAppRatioReport(c.env.DB, { ...params, locale: loc });
  return c.html(layout({
    title: words(loc)('应用统计与渠道占比', 'App ratios') + ' · VoxPop',
    body: appRatioHtml(loc, report, reg, params, c.req.query('notice')),
    locale: loc,
    path: curPath(c),
    head: assets,
  }));
});

admin.post('/admin/apps/anchor', async c => {
  const form = await c.req.parseBody();
  const params = appActivityParams({
    mode: 'ratio',
    app: String(form.app ?? ''),
    channel: String(form.filterChannel ?? ''),
    os: String(form.filterOs ?? ''),
    days: String(form.filterDays ?? ''),
    bucket: String(form.filterBucket ?? ''),
  });
  const backPath = appActivityReturnPath(params);
  if (!params.app) return redirect(c, backPath, 'invalid_anchor');

  if (String(form.action ?? '') === 'clear') {
    await deleteAppActivityAnchor(c.env.DB, params.app);
    return redirect(c, backPath, 'anchor_cleared');
  }

  const iosChannel = String(form.iosChannel ?? 'appstore').trim().toLowerCase() || 'appstore';
  const androidChannel = String(form.androidChannel ?? 'googleplay').trim().toLowerCase() || 'googleplay';
  const iosOptInPct = parseOptInPct(form.iosOptInPct);
  const iosDau = parseAnchorCount(form.iosDau);
  const iosWau = parseAnchorCount(form.iosWau);
  const iosMau = parseAnchorCount(form.iosMau);
  const androidDau = parseAnchorCount(form.androidDau);
  const androidWau = parseAnchorCount(form.androidWau);
  const androidMau = parseAnchorCount(form.androidMau);
  const note = String(form.note ?? '').trim().slice(0, 120);

  if (
    !isAppTag(iosChannel) || !isAppTag(androidChannel) || iosChannel === androidChannel ||
    iosOptInPct === null || iosDau === null || iosWau === null || iosMau === null ||
    androidDau === null || androidWau === null || androidMau === null
  ) {
    return redirect(c, backPath, 'invalid_anchor');
  }

  if (iosDau + iosWau + iosMau + androidDau + androidWau + androidMau === 0) {
    await deleteAppActivityAnchor(c.env.DB, params.app);
    return redirect(c, backPath, 'anchor_cleared');
  }

  const saved = await saveAppActivityAnchor(c.env.DB, {
    app: params.app,
    iosChannel,
    androidChannel,
    iosOptInPct,
    iosDau,
    iosWau,
    iosMau,
    androidDau,
    androidWau,
    androidMau,
    note,
  });
  return redirect(c, backPath, saved ? 'anchor_saved' : 'invalid_anchor');
});

admin.get('/admin/apps/export', async c => {
  const loc = localeOf(c), params = appActivityParams(c.req.query());
  const csv = params.mode === 'activity'
    ? await exportClientActivityCsv(c.env.DB, { ...params, locale: loc })
    : await exportAppRatioCsv(c.env.DB, { ...params, locale: loc });
  const suffix = [
    params.mode === 'activity' ? 'activity' : 'ratio',
    params.app || 'all',
    params.os || '',
    params.channel || '',
    params.mode === 'ratio' && params.bucket === 'all' ? 'all' : '',
    `${params.days}d`,
  ].filter(Boolean).join('-');
  return c.body(csv, 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="voxpop-app-${suffix}.csv"`,
  });
});

admin.get('/admin/registry', async c => {
  const loc = localeOf(c);
  return c.html(layout({ title: words(loc)('应用与渠道标签', 'App and channel tags') + ' · VoxPop', body: registryHtml(loc, await registry(c.env.DB, loc), c.req.query('notice')), locale: loc, path: curPath(c), head: assets }));
});
admin.post('/admin/registry/add', async c => {
  const form = await c.req.parseBody(), kind = String(form.kind || '');
  const slug = String(form.slug || '').trim().toLowerCase(), name = String(form.name || '').trim();
  if (!isKind(kind) || !isAppTag(slug) || !name || name.length > 32) return redirect(c, '/admin/registry', 'invalid_tag');
  await addRegistry(c.env.DB, kind, slug, name);
  return redirect(c, '/admin/registry', 'tag_saved');
});
admin.post('/admin/registry/delete', async c => {
  const form = await c.req.parseBody(), kind = String(form.kind || ''), slug = String(form.slug || '').trim().toLowerCase();
  if (!isKind(kind) || !isAppTag(slug)) return redirect(c, '/admin/registry', 'invalid_tag');
  try { await deleteRegistry(c.env.DB, kind, slug); }
  catch (e) {
    if (e instanceof Error && e.message === 'tag_in_use') return redirect(c, '/admin/registry', 'tag_in_use');
    throw e;
  }
  return redirect(c, '/admin/registry', 'tag_removed');
});

// Preserve exact deadlines from older clients when a date control submits the same day.
function readDeadline(form: Record<string, unknown>, current: number | null): number | null | 'invalid' {
  if ('deadline' in form) {
    const day = String(form.deadline || '');
    if (!day) return null;
    if (day === dateValue(current)) return current;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'invalid';
    const n = Date.parse(day + 'T23:59:59Z') / 1000;
    return Number.isSafeInteger(n) && dateValue(n) === day && n > nowSec() ? n : 'invalid';
  }
  if ('closeAt' in form) {
    if (form.closeAt === '') return null;
    const n = Number(form.closeAt);
    return Number.isSafeInteger(n) && n <= MAX_DATE_SECONDS && (n === current || n > nowSec()) ? n : 'invalid';
  }
  return current;
}

admin.post('/admin/polls/:id/open', async c => {
  const db = c.env.DB, id = c.req.param('id'), form = await c.req.parseBody();
  const poll = await getPoll(db, id);
  if (!poll) return missing(c);
  const close = readDeadline(form, poll.close_at), path = reportPath(id, 'settings');
  if (close === 'invalid' || (close !== null && close <= nowSec())) return redirect(c, path, 'bad_deadline');
  // Recheck the saved deadline in the update. A concurrent save can change it after the form was read.
  const result = await db.prepare(`UPDATE polls SET status='open', closed_at=NULL, close_at=?
    WHERE id=? AND close_at IS ? AND (? IS NULL OR ?>unixepoch())`).bind(close, id, poll.close_at, close, close).run();
  return redirect(c, path, result.meta.changes ? 'opened' : 'bad_deadline');
});
admin.post('/admin/polls/:id/close', async c => {
  const id = c.req.param('id');
  await setPollStatus(c.env.DB, id, 'closed');
  return redirect(c, reportPath(id, 'settings'), 'closed');
});
admin.post('/admin/polls/:id/delete', async c => {
  await deletePoll(c.env.DB, c.req.param('id'));
  return redirect(c, '/admin', 'deleted');
});
for (const action of ['list', 'unlist'] as const) {
  admin.post('/admin/polls/:id/' + action, async c => {
    const id = c.req.param('id')!;
    await setPollVisibility(c.env.DB, id, action === 'list' ? 'listed' : 'unlisted');
    return redirect(c, reportPath(id, 'settings'), 'saved');
  });
}

function parseList(raw: unknown, test: (key: string) => boolean) {
  const input = Array.isArray(raw) ? raw : [raw || ''];
  const parts = [...new Set(input.flatMap(v => String(v).split(/[\s,，]+/)).filter(Boolean))];
  return parts.length <= 8 && parts.every(test) ? parts.join(',') : null;
}
admin.post('/admin/polls/:id/meta', async c => {
  const id = c.req.param('id'), path = reportPath(id, 'settings'), form = await c.req.parseBody({ all: true }), db = c.env.DB;
  const poll = await getPoll(db, id);
  if (!poll) return missing(c);
  const title = String(form.titleEn || '').trim(), accent = String(form.accent || '').trim().replace(/^#/, '').toLowerCase();
  const apps = parseList(form.apps, isAppTag), channels = parseList(form.channels, isAppTag);
  const keys = 'extraKeys' in form ? parseList(form.extraKeys, isMetricKey) : poll.extra_keys;
  if (keys === null || apps === null || channels === null || title.length > 80 || (accent && !/^[0-9a-f]{6}$/.test(accent))) return redirect(c, path, 'invalid_settings');
  const deadline = readDeadline(form, poll.close_at);
  if (deadline === 'invalid') return redirect(c, path, 'bad_deadline');
  const full = form.formVersion === '2';
  // Older forms supplied apps/channels as unchecked checkboxes and omitted publication fields.
  // Keep untouched modern fields at their current value in the same D1 statement.
  await db.prepare(`UPDATE polls SET title_en=?,accent=?,apps=?,channels=?,
      extra_keys=CASE WHEN ? THEN ? ELSE extra_keys END,
      close_at=CASE WHEN ? THEN ? ELSE close_at END,
      visibility=CASE WHEN ? THEN ? ELSE visibility END WHERE id=?`)
    .bind(title, accent ? '#' + accent : '', apps, channels,
      Number('extraKeys' in form), keys, Number(deadline !== poll.close_at), deadline,
      Number(full || 'listed' in form), form.listed === '1' || form.listed === 'on' ? 'listed' : 'unlisted', id).run();
  return redirect(c, path, 'saved');
});

admin.get('/admin/polls/:id/export', async c => {
  const id = c.req.param('id'), csv = c.req.query('format') === 'csv';
  const filters = readResultFilters(new URL(c.req.url).searchParams);
  if (!filters) return c.json({ error: 'invalid_result_filters' }, 400);
  const data = csv ? await exportPollCsv(c.env.DB, id, localeOf(c), 'workspace', filters) : await exportPoll(c.env.DB, id, filters);
  if (data == null) return c.json({ error: 'poll_not_found' }, 404);
  return c.body(typeof data === 'string' ? data : JSON.stringify(data, null, 2), 200, {
    'content-type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
    'content-disposition': 'attachment; filename="voxpop-' + id + '.' + (csv ? 'csv' : 'json') + '"',
  });
});
admin.post('/admin/cron/run', async c => c.json({ ok: true, ...await runDailyRollup(c.env) }));

admin.get('/admin/p/:id', async c => {
  const loc = localeOf(c), db = c.env.DB, p = await getPoll(db, c.req.param('id'));
  if (!p) return missing(c);
  const param = new URL(c.req.url).searchParams;
  const tab = (['audience', 'distribution', 'settings'].find(k => k === param.get('tab')) || 'results') as ReportTab;
  let content: string;
  let status: 200 | 400 = 200;
  switch (tab) {
    case 'results': {
      const days = param.get('days') === '14' ? 14 : 7;
      const filters = readResultFilters(param);
      if (!filters) {
        const l = words(loc);
        status = 400;
        content = `<section class="panel"><p role="alert">${l('筛选条件无效，请检查日期和所选维度。', 'Check the dates and selected filter values.')}</p>
          <a class="btn" href="${url(reportPath(p.id, 'results'), loc)}">${l('清除筛选', 'Clear filters')}</a></section>`;
        break;
      }
      const [report, series, views, choices, reg] = await Promise.all([
        buildResults(db, p, true, loc, undefined, filters), getDailySeries(db, p.id, days, filters),
        getPollPageviews(db, p.id, filters), getResultFilterChoices(db, p.id), registry(db, loc),
      ]);
      content = resultsHtml(loc, p, report, series, views, { filters, choices, registry: reg, trendDays: days });
      break;
    }
    case 'audience': {
      const compare = param.get('compare') === 'lang' ? 'lang' : 'device';
      const [breakdown, cross, sources, reg] = await Promise.all([
        getBreakdown(db, p.id), getCrossAnalysis(db, p, loc, compare), getAppSourceCounts(db, p.id), registry(db, loc),
      ]);
      content = audienceHtml(loc, p, breakdown, cross, param, sources, reg);
      break;
    }
    case 'distribution': {
      const reg = await registry(db, loc);
      const selectedApp = param.get('app');
      const app = selectedApp === '' || isAppTag(selectedApp) ? selectedApp : tags(p.apps)[0] ?? reg.apps[0]?.slug ?? '';
      const selectedChannel = param.get('channel');
      const channel = isAppTag(selectedChannel) ? selectedChannel : '';
      content = distributionHtml(loc, p, reg, new URL(c.req.url).origin, app, channel);
      break;
    }
    case 'settings': content = settingsHtml(loc, p, await registry(db, loc)); break;
  }
  return c.html(layout({ title: pick(loc, p.title, p.title_en) + ' · VoxPop', body: detailHtml(loc, p, tab, content, c.req.query('notice')), locale: loc, path: curPath(c), head: assets }), status);
});
