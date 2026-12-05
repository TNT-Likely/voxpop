import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Env, OptionRow, QuestionRow, ResultPolicy } from '../types';
import { esc, fmtDate, isClosed, jsonForScript } from '../lib/util';
import { layout, notFoundBody, signal, words } from '../lib/html';
import { t, type Locale } from '../lib/i18n';
import { localeOf, localPath } from '../lib/locale';
import { PUBLIC_DAILY_LIMIT } from '../lib/parse';
import {
  buildResults,
  getOptionsByQuestionIds,
  getPoll,
  getQuestions,
  getReceipt,
  listOpenPolls,
  pick,
  type RegistryEntry
} from '../lib/db';
import { ensureVid, voterHash } from '../lib/identity';
import { ensureCreatorBrowser, isOriginalCreator } from '../lib/owner';

export const pages = new Hono<{ Bindings: Env }>();
type PageContext = Context<{ Bindings: Env }>;
export const curPath = (c: PageContext) => {
  const u = new URL(c.req.url);
  return u.pathname + u.search;
};
const policyLabel = (loc: Locale, policy: ResultPolicy) =>
  t(loc, { always: 'policyAlways', after_vote: 'policyAfterVote', after_close: 'policyAfterClose' }[policy]);
const qrScript =
  '<script src="/assets/vendor/qrcode.min.js" defer></script><script src="/assets/share.js" defer></script>';
const formScripts = '<script src="/assets/poll-form.js" defer></script>';

export function challengeKey(env: Env) {
  return env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY ? env.TURNSTILE_SITE_KEY : '';
}
const challengeScript = (key: string) =>
  key
    ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>'
    : '';

export function pollQuestions(rows: QuestionRow[], options: Map<string, OptionRow[]>, loc: Locale) {
  return rows.map((q) => ({
    id: q.id,
    type: q.type,
    title: pick(loc, q.title, q.title_en),
    required: !!q.required,
    maxChoices: q.max_choices,
    maxLen: q.max_len,
    options: (options.get(q.id) || []).map((o) => ({
      id: o.id,
      parentId: o.parent_id,
      label: pick(loc, o.label, o.label_en)
    }))
  }));
}

pages.get('/', async (c) => {
  const loc = localeOf(c),
    l = words(loc);
  ensureVid(c);
  const rows = await listOpenPolls(c.env.DB);
  const cards = rows.map(
    (
      p
    ) => `<a href="${esc(localPath('/p/' + p.id, loc))}" class="poll-card"><div class="card-top"><span class="category">${policyLabel(loc, p.result_policy)}</span><span class="qcount">${p.question_count} ${l('道题', p.question_count === 1 ? 'question' : 'questions')}</span></div>
    <h2>${esc(pick(loc, p.title, p.title_en))}</h2><p>${esc(pick(loc, p.description, p.description_en))}</p><div class="card-bottom"><span>${p.response_count} ${l('份答卷', p.response_count === 1 ? 'response' : 'responses')}</span><span>${p.close_at ? t(loc, 'closingOn', { date: fmtDate(p.close_at, loc, true) }) : l('长期开放', 'No deadline')}</span><span class="card-arrow" aria-hidden="true">→</span></div></a>`
  );
  return c.html(
    layout({
      title: '众声 VoxPop · ' + t(loc, 'tagline'),
      locale: loc,
      path: curPath(c),
      body: `<div class="title-row"><div class="title-group">${signal}<h1>${t(loc, 'ongoingTitle')}</h1></div><span class="list-count">${rows.length} ${l('份问卷', rows.length === 1 ? 'poll' : 'polls')}</span></div><div class="poll-grid">${cards.join('') || `<div class="empty">${t(loc, 'emptyHome')}</div>`}</div>`
    })
  );
});

async function pollPage(c: PageContext, view: 'poll' | 'results' | 'embed' | 'share') {
  const embed = view === 'embed',
    appChrome = embed && c.req.query('chrome') === 'app',
    transparentBackground = appChrome && c.req.query('background') === 'transparent',
    preview = embed && c.req.query('preview') === '1';
  const loc = localeOf(c, !preview),
    l = words(loc),
    p = await getPoll(c.env.DB, c.req.param('id')!);
  const path = curPath(c);
  c.header('Cache-Control', 'private, no-store');
  if (!p || p.status === 'draft')
    return c.html(
      layout({ title: '404 · VoxPop', body: notFoundBody(loc, embed), locale: loc, path, embed, appChrome, transparentBackground, preview }),
      404
    );
  const title = pick(loc, p.title, p.title_en),
    desc = pick(loc, p.description, p.description_en);
  const base = '/p/' + p.id;
  const custom = c.req.query('accent')?.replace(/^#/, '') || '';
  const override = /^[a-f0-9]{6}$/i.test(custom) ? custom : '';
  const accent = override ? '#' + override : p.accent;
  const pollPath = (suffix = '') => {
    const dest = new URL(base + suffix, c.req.url);
    if (override) dest.searchParams.set('accent', override);
    return localPath(dest.pathname + dest.search, loc);
  };
  const url = (suffix = '') => esc(pollPath(suffix));
  const canonical = new URL(pollPath(), c.req.url).href;
  const closed = isClosed(p),
    policy = policyLabel(loc, p.result_policy);
  let receipt: string | null = null;
  if (!preview && (view !== 'share' || (!closed && p.result_policy === 'after_vote'))) {
    const incoming = getCookie(c, 'vp_vid') || '';
    ensureVid(c);
    if (p.dedup_mode !== 'open') {
      const hash = await voterHash(
        c.env,
        p,
        incoming,
        c.req.header('CF-Connecting-IP') || '0.0.0.0',
        c.req.header('User-Agent') || ''
      );
      receipt = await getReceipt(c.env.DB, p.id, hash);
    }
  }
  const visible = closed || p.result_policy === 'always' || (p.result_policy === 'after_vote' && !!receipt);
  if (view === 'share') {
    const results =
      visible && c.req.query('poster') === 'results' ? await buildResults(c.env.DB, p, false, loc) : null;
    const info = {
      title,
      link: canonical,
      accent: accent || '#f8c91c',
      policy,
      report: results
        ? {
            total: results.total,
            questions: results.questions.map((q) => ({
              title: q.title,
              type: q.type,
              answerCount: q.answerCount,
              options: q.options?.map(({ label, count, percent }) => ({ label, count, percent })) ?? []
            }))
          }
        : null
    };
    const mode = visible
      ? `<nav class="actions poster-mode" aria-label="${l('海报内容', 'Poster content')}"><a class="btn small" href="${url('/share')}"${results ? '' : ' aria-current="page"'}>${l('邀请参与', 'Invitation')}</a><a class="btn small" href="${url('/share?poster=results')}"${results ? ' aria-current="page"' : ''}>${l('分享结果', 'Results')}</a></nav>`
      : '';
    const selector = results
      ? `<label class="field"><span>${l('展示题目', 'Question to show')}</span><select id="poster-question">${results.questions.map((q, i) => `<option value="${i}">${i + 1}. ${esc(q.title)}</option>`).join('')}</select></label>`
      : '';
    const body = `<a class="back" href="${url()}">‹ ${l('返回问卷', 'Back to poll')}</a><div class="heading"><h1>${l('分享问卷', 'Share poll')}</h1></div><div class="share-grid"><div class="poster-wrap"><canvas id="poster" width="630" height="760" aria-label="${esc(title)}"></canvas></div>
    <section class="panel share-side"><h2>${esc(title)}</h2>${mode}${selector}<label class="field"><span>${t(loc, 'publicLink')}</span><input readonly id="share-url" value="${esc(canonical)}"></label><div class="actions"><button class="btn" data-copy="share-url">${l('复制链接', 'Copy link')}</button><button class="btn primary" id="download-poster">${l('下载海报 PNG', 'Download PNG')}</button></div><output class="feedback" aria-live="polite"></output></section></div><script type="application/json" id="share-data">${jsonForScript(info)}</script>`;
    return c.html(layout({ title: title + ' · VoxPop', locale: loc, path, body, head: qrScript, accent }));
  }
  const questions = await getQuestions(c.env.DB, p.id);
  const optionsMap = await getOptionsByQuestionIds(
    c.env.DB,
    questions.map((q) => q.id)
  );
  const results = visible ? await buildResults(c.env.DB, p, false, loc, { questions, optionsMap }) : null;
  const data = {
    locale: loc,
    id: p.id,
    receipt,
    closed,
    policy: p.result_policy,
    dedup: p.dedup_mode,
    view,
    results,
    questions: pollQuestions(questions, optionsMap, loc),
    siteKey: preview || closed || receipt || view === 'results' ? '' : challengeKey(c.env),
    preview,
    extraKeys: p.extra_keys
      .split(',')
      .map((key) => key.trim())
      .filter(Boolean)
  };
  const textNotice = p.owner_browser_hash && view !== 'results' && !closed && !receipt &&
    questions.some((question) => question.type === 'text')
    ? `<p class="notice">${t(loc, 'creatorTextNotice')}</p>`
    : '';
  const tail = appChrome
    ? ''
    : `<div class="page-tail">${view === 'poll' ? `<a class="text-btn" data-results-link href="${url('/results')}"${visible ? '' : ' hidden'}>${l('结果页', 'Results page')}</a>` : ''}<a class="text-btn" href="${url(view === 'results' && visible ? '/share?poster=results' : '/share')}"${embed ? ' target="_blank" rel="noopener"' : ''}>${l('分享问卷', 'Share poll')}${embed ? ' ↗' : ''}</a></div>`;
  const body = `${embed ? '' : view === 'results' ? `<a class="back" href="${url()}">‹ ${l('返回问卷', 'Back to poll')}</a>` : `<a class="back" href="${localPath('/', loc)}">‹ ${l('问卷广场', 'Explore')}</a>`}<div class="heading"><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}</div>
  <div class="meta"><span class="status ${closed ? '' : 'open'}">${t(loc, closed ? 'statusClosed' : 'statusOpen')}</span><span>${questions.length} ${l('道题', questions.length === 1 ? 'question' : 'questions')}</span><span>${policy}</span>${p.close_at ? `<span>${t(loc, 'closingOn', { date: fmtDate(p.close_at, loc, true) })}</span>` : ''}</div>${textNotice}<div id="vp-root"><noscript>${t(loc, 'needJs')}</noscript></div>
  ${tail}<script id="vp-data" type="application/json">${jsonForScript(data)}</script>`;
  return c.html(
    layout({
      title: title + ' · VoxPop',
      description: desc,
      body,
      locale: loc,
      path,
      accent,
      embed,
      appChrome,
      transparentBackground,
      preview,
      width: 'reader',
      og: { title, description: desc, url: canonical },
      head: formScripts + '<script src="/assets/poll.js" defer></script>' + challengeScript(data.siteKey)
    })
  );
}
pages.get('/p/:id', (c) => pollPage(c, 'poll'));
pages.get('/embed/:id', (c) => pollPage(c, 'embed'));
pages.get('/p/:id/results', (c) => pollPage(c, 'results'));
pages.get('/p/:id/share', (c) => pollPage(c, 'share'));
pages.get('/p/:id/published', async (c) => {
  const loc = localeOf(c),
    l = words(loc),
    p = await getPoll(c.env.DB, c.req.param('id'));
  c.header('Cache-Control', 'private, no-store');
  if (!p || p.status === 'draft')
    return c.html(layout({ locale: loc, title: '404', body: notFoundBody(loc), path: curPath(c) }), 404);
  const base = '/p/' + p.id;
  const manage = await isOriginalCreator(c, p);
  const body = `<div class="heading"><h1>${l('问卷已发布', 'Your poll is published')}</h1></div><section class="panel"><div class="receipt"><span class="seal">✓</span><div><h2>${esc(pick(loc, p.title, p.title_en))}</h2><p>${p.visibility === 'listed' ? l('已收录到问卷广场', 'Listed on Explore') : l('持链接即可参与', 'Available by link')}</p></div></div><div class="form-tail"><a class="btn primary" href="${esc(localPath(base, loc))}">${l('打开问卷', 'Open poll')}</a><a class="btn" href="${esc(localPath(base + '/share', loc))}">${l('分享链接与海报', 'Share link and poster')}</a>
  ${manage ? `<a class="btn" href="${esc(localPath('/manage/' + p.id, loc))}">${l('管理这份问卷', 'Manage this poll')}</a>` : ''}
  ${c.req.query('workspace') === '1' ? `<a class="btn" href="${esc(localPath('/admin/p/' + p.id + '?tab=distribution', loc))}">${l('分发设置', 'Distribution')}</a>` : ''}</div>
  ${manage ? `<p class="hint">${l('在管理页查看答卷，并复制私人管理链接留存。', 'Open the management page to view responses and save your private management link.')}</p>` : ''}</section>`;
  return c.html(
    layout({ locale: loc, title: l('问卷已发布', 'Poll published'), body, path: curPath(c), width: 'reader' })
  );
});

export interface RegistryLists {
  apps: RegistryEntry[];
  channels: RegistryEntry[];
}
export function editorPage(c: PageContext, loc: Locale, registry?: RegistryLists, initial?: unknown) {
  const l = words(loc),
    title = registry ? l('后台建卷', 'Create a workspace poll') : t(loc, 'publicNewTitle');
  const key = registry ? '' : challengeKey(c.env);
  const editor = { registry, initial, siteKey: key, dailyLimit: PUBLIC_DAILY_LIMIT };
  const body = `<a class="back" href="${localPath(registry ? '/admin' : '/', loc)}">‹ ${registry ? l('工作台', 'Workspace') : l('问卷广场', 'Explore')}</a><div class="heading"><h1>${title}</h1></div>
  <div id="editor"><noscript>${t(loc, 'needJs')}</noscript></div><script type="application/json" id="editor-data">${jsonForScript(editor)}</script>`;
  return c.html(
    layout({
      title: title + ' · VoxPop',
      locale: loc,
      path: curPath(c),
      width: 'reader',
      body,
      head: formScripts + '<script src="/assets/admin.js" defer></script>' + challengeScript(key),
      createEndpoint: registry ? '/api/admin/polls' : '/api/public/polls'
    })
  );
}
pages.get('/new', (c) => {
  c.header('Cache-Control', 'private, no-store');
  ensureVid(c);
  ensureCreatorBrowser(c);
  return editorPage(c, localeOf(c));
});

for (const page of ['guide', 'privacy'] as const) {
  pages.get('/' + page, (c) => {
    const loc = localeOf(c),
      l = words(loc),
      guide = page === 'guide',
      title = guide ? l('使用指南', 'Using VoxPop') : l('隐私说明', 'Privacy');
    const sections = guide
      ? [
          [
            l('参与问卷', 'Take a poll'),
            l(
              '选择问卷，完成必答题后提交。问卷标明结果会在什么时候公布。',
              'Open a poll and answer its required questions. Each poll shows when its results become visible.'
            ),
            '/',
            l('问卷广场', 'Explore')
          ],
          [
            l('建卷与分享', 'Create and share'),
            l(
              '选择模板，填写中文题目并补充英文翻译。预览试填后即可发布并下载二维码海报。在发起问卷的浏览器中打开「我发起的」管理问卷，也可保存私人管理链接以便换设备使用。',
              'Choose a template, write the Chinese questions and add optional English translations. Test the preview, publish, and download a QR poster. Use My polls in the original browser to manage polls, or save the private management link for another device.'
            ),
            '/new',
            t(loc, 'newPoll')
          ],
          [
            l('管理与嵌入', 'Manage and embed'),
            l(
              '登录工作台可查看报告、导出答卷，并在分发页复制网页嵌入代码。',
              'Sign in to view reports, export responses and copy embed code from Distribution.'
            ),
            '/admin',
            l('打开工作台', 'Open workspace')
          ]
        ]
      : [
          [
            l('答卷与公开结果', 'Responses and public results'),
            l(
              '公开页展示计数和比例。站点管理员可以查看文字答复。新建的自助问卷会在答题前说明发起人也可查看文字答复。',
              'Public results show counts and percentages. Site administrators can view written answers. New self-service polls tell participants when the poll creator can also see written answers.'
            )
          ],
          [
            l('设备防重', 'Duplicate protection'),
            l(
              '通过第一方标识和不可逆摘要识别重复答卷。统计中不保存原始 IP、浏览器标识串或管理密钥。',
              'A first-party identifier and a keyed digest help detect repeat responses. Analytics do not store raw IP addresses, user-agent strings or admin keys.'
            )
          ],
          [
            l('本机草稿', 'Drafts on your device'),
            l(
              '建卷草稿保存在当前浏览器中，可在编辑器里清除。',
              'Creator drafts stay in this browser and can be cleared in the editor.'
            )
          ]
        ];
    return c.html(
      layout({
        title: title + ' · VoxPop',
        locale: loc,
        path: curPath(c),
        width: 'reader',
        body:
          `<div class="heading"><h1>${title}</h1></div>` +
          sections
            .map(
              ([h, txt, path, label]) =>
                `<section class="panel guide"><h2>${h}</h2><p>${txt}</p>${path ? `<a class="text-btn" href="${localPath(path, loc)}">${label} →</a>` : ''}</section>`
            )
            .join('')
      })
    );
  });
}
