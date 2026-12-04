import { Hono, type Context } from 'hono';
import { buildResults, exportPollCsv, getPoll, pick } from '../lib/db';
import { layout, words } from '../lib/html';
import { localPath, localeOf } from '../lib/locale';
import {
  creatorBrowserHash, hasManagementAccess, managementLinkToken, setManagementSession, unlockManagement,
} from '../lib/owner';
import { clampInt, esc, fmtDate, isClosed, nowSec } from '../lib/util';
import type { Env, PollRow } from '../types';
import { questionResultsHtml } from './admin-report';
import { statusBadge, url } from './admin-views';
import { curPath } from './pages';

type OwnerEnv = { Bindings: Env };
type OwnerContext = Context<OwnerEnv>;
export const owner = new Hono<OwnerEnv>();

owner.use('*', async (c, next) => {
  if (c.req.path !== '/my-polls' && !c.req.path.startsWith('/manage/')) return next();
  c.header('Cache-Control', 'private, no-store');
  // Same-origin form navigation needs the browser's Origin header.
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "frame-ancestors 'none'");
  if (c.req.method === 'POST' && c.req.header('Origin') !== new URL(c.req.url).origin)
    return c.json({ error: 'forbidden' }, 403);
  await next();
});

owner.get('/my-polls', async (c) => {
  const loc = localeOf(c), l = words(loc), title = l('我发起的问卷', 'My polls');
  const hash = await creatorBrowserHash(c);
  const page = clampInt(c.req.query('page'), 1, 100000, 1), size = 20;
  const polls = hash ? (await c.env.DB.prepare(
    `SELECT id, title, title_en, created_at, close_at, status FROM polls
     WHERE owner_browser_hash <> '' AND owner_browser_hash = ? AND status <> 'draft'
     ORDER BY created_at DESC, id LIMIT ? OFFSET ?`
  ).bind(hash, size + 1, (page - 1) * size).all<Pick<PollRow, 'id' | 'title' | 'title_en' | 'created_at' | 'close_at' | 'status'>>()).results : [];
  const cards = polls.slice(0, size).map((p) => `<a class="poll-card" href="${url('/manage/' + p.id, loc)}">
    <h2>${esc(pick(loc, p.title, p.title_en))}</h2><div class="card-bottom">${statusBadge(p, loc)}
    <span>${fmtDate(p.created_at, loc)}</span><span class="card-arrow" aria-hidden="true">→</span></div></a>`).join('');
  const empty = `<section class="panel"><p>${l('此浏览器还没有发起的问卷。换过设备或清除过 Cookie，可以用保存的管理链接进入。', 'No polls were created in this browser. If you changed devices or cleared cookies, open your saved management link.')}</p>
    <div class="actions"><a class="btn primary" href="${url('/new', loc)}">${l('新建问卷', 'New poll')}</a></div></section>`;
  const pagination = page > 1 || polls.length > size ? `<nav class="page-tail" aria-label="${l('问卷分页', 'Poll pages')}">
    ${page > 1 ? `<a class="btn" href="${url('/my-polls?page=' + (page - 1), loc)}">${l('上一页', 'Previous')}</a>` : ''}
    ${polls.length > size ? `<a class="btn" href="${url('/my-polls?page=' + (page + 1), loc)}">${l('下一页', 'Next')}</a>` : ''}</nav>` : '';
  const body = `<div class="heading"><h1>${title}</h1></div>${cards ? `<div class="poll-grid">${cards}</div>` : empty}${pagination}`;
  return c.html(layout({ title, locale: loc, body, path: curPath(c), privatePage: true }));
});

async function managedPoll(c: OwnerContext, id: string) {
  if (!/^[a-z0-9]{1,16}$/.test(id)) return null;
  const poll = await getPoll(c.env.DB, id);
  return poll && poll.status !== 'draft' && poll.owner_browser_hash && poll.owner_link_nonce ? poll : null;
}

function goToManagement(c: OwnerContext, id: string, notice?: string) {
  const path = '/manage/' + id + (notice ? '?notice=' + notice : '');
  return c.redirect(localPath(path, localeOf(c)), 303);
}

owner.get('/manage/:id', async (c) => {
  const id = c.req.param('id'), loc = localeOf(c), l = words(loc);
  const p = await managedPoll(c, id);
  const path = '/manage/' + id;
  const head = '<script defer src="/assets/owner.js"></script>';
  const back = `<a class="back" href="${url('/my-polls', loc)}">‹ ${l('我发起的', 'My polls')}</a>`;
  if (!p || !await hasManagementAccess(c, p)) {
    const title = l('管理问卷', 'Manage poll');
    const body = `${back}<section class="panel"><h1>${title}</h1><p>${l('请使用发起问卷时的浏览器，或打开你保存的完整管理链接。', 'Use the browser that created this poll, or open your full saved management link.')}</p>
      <output class="feedback" aria-live="polite"></output></section>`;
    return c.html(layout({ title, locale: loc, path, body, head, width: 'narrow', privatePage: true }));
  }

  const [report, token] = await Promise.all([buildResults(c.env.DB, p, true, loc), managementLinkToken(c, p)]);
  const title = pick(loc, p.title, p.title_en);
  const invite = new URL(localPath('/p/' + p.id, loc), c.req.url).href;
  const management = new URL(localPath(path, loc), c.req.url);
  management.hash = token;
  const notice = c.req.query('notice');
  const status = notice === 'rotated'
    ? l('管理链接已更换，请保存新链接。', 'Management link replaced. Save the new link.')
    : notice === 'closed' ? l('问卷已截止收集。', 'The poll is closed.') : '';
  const body = `${back}<div class="heading"><h1>${esc(title)}</h1></div>
    <div class="meta">${statusBadge(p, loc)}<span>${report.total} ${l('份答卷', report.total === 1 ? 'response' : 'responses')}</span></div>
    ${status ? `<p class="notice" role="status">${status}</p>` : ''}
    <section class="panel"><h2>${l('分享与管理', 'Sharing and access')}</h2>
      <label class="field"><span>${l('参与者邀请链接', 'Participant invitation link')}</span><input id="invite-link" readonly value="${esc(invite)}"></label>
      <div class="actions"><button class="btn" type="button" data-copy="invite-link">${l('复制邀请链接', 'Copy invitation link')}</button><a class="btn" href="${url('/p/' + p.id + '/share', loc)}">${l('分享海报', 'Share poster')}</a></div>
      <details class="management-links"><summary>${l('私人管理链接', 'Private management link')}</summary>
        <p class="hint">${l('保存此链接可换设备管理。持有者可以查看和导出答卷、截止收集。', 'Save this link to manage on another device. Anyone holding it can view and export responses and close this poll.')}</p>
        <label class="field"><span>${l('管理链接', 'Management link')}</span><input id="management-link" readonly value="${esc(management.href)}"></label>
        <div class="actions"><button class="btn" type="button" data-copy="management-link">${l('复制管理链接', 'Copy management link')}</button>
        <form method="post" action="${url(path + '/rotate', loc)}" data-confirm="${l('更换管理链接？旧链接和通过旧链接进入的其他设备会失去访问权限。', 'Replace the management link? The old link and other devices using it will lose access.')}">
          <button class="btn">${l('更换管理链接', 'Replace management link')}</button></form></div></details>
      <output class="feedback" aria-live="polite"></output>
    </section>
    <div class="section-head"><h2>${l('逐题结果', 'Question results')}</h2><div class="actions">
      <a class="btn small" href="${url(path + '/export', loc)}">${l('导出 CSV', 'Export CSV')} ↓</a>
      ${isClosed(p) ? '' : `<form method="post" action="${url(path + '/close', loc)}" data-confirm="${l('确认截止收集这份问卷的答卷？', 'Close this poll to new responses?')}">
        <button class="btn small">${l('截止收集', 'Close poll')}</button></form>`}
    </div></div>${questionResultsHtml(loc, report)}`;
  return c.html(layout({ title: title + ' · ' + l('管理问卷', 'Manage poll'), locale: loc, path, body, head, width: 'reader', privatePage: true }));
});

owner.post('/manage/:id/unlock', async (c) => {
  const body = await c.req.json<{ token?: unknown }>().catch(() => null);
  const p = await managedPoll(c, c.req.param('id'));
  if (!p || !await unlockManagement(c, p, body?.token)) return c.json({ error: 'forbidden' }, 403);
  return c.json({ ok: true });
});

owner.get('/manage/:id/export', async (c) => {
  const p = await managedPoll(c, c.req.param('id'));
  if (!p || !await hasManagementAccess(c, p)) return c.json({ error: 'forbidden' }, 403);
  const csv = await exportPollCsv(c.env.DB, p.id, localeOf(c), 'creator');
  if (csv === null) return c.json({ error: 'poll_not_found' }, 404);
  return c.body(csv, 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="voxpop-' + p.id + '.csv"',
  });
});

owner.post('/manage/:id/close', async (c) => {
  const p = await managedPoll(c, c.req.param('id'));
  if (!p || !await hasManagementAccess(c, p)) return c.json({ error: 'forbidden' }, 403);
  if (isClosed(p)) return goToManagement(c, p.id, 'closed');
  const result = await c.env.DB.prepare(
    `UPDATE polls SET status = 'closed', closed_at = ? WHERE id = ? AND owner_link_nonce = ?
     AND status = 'open' AND (close_at IS NULL OR close_at > unixepoch())`
  ).bind(nowSec(), p.id, p.owner_link_nonce).run();
  return goToManagement(c, p.id, result.meta.changes ? 'closed' : undefined);
});

owner.post('/manage/:id/rotate', async (c) => {
  const p = await managedPoll(c, c.req.param('id'));
  if (!p || !await hasManagementAccess(c, p)) return c.json({ error: 'forbidden' }, 403);
  const nonce = crypto.randomUUID();
  const result = await c.env.DB.prepare(
    'UPDATE polls SET owner_link_nonce = ? WHERE id = ? AND owner_link_nonce = ?'
  ).bind(nonce, p.id, p.owner_link_nonce).run();
  if (!result.meta.changes) return goToManagement(c, p.id);
  await setManagementSession(c, { ...p, owner_link_nonce: nonce });
  return goToManagement(c, p.id, 'rotated');
});
