import type { PollRow } from '../types';
import type { adminListPolls, DashboardStats, PollFilters, RegistryEntry } from '../lib/db';
import { pick } from '../lib/db';
import { words } from '../lib/html';
import { t, type Locale } from '../lib/i18n';
import { localPath } from '../lib/locale';
import { esc, fmtDate, isClosed, MAX_DATE_SECONDS } from '../lib/util';

export interface Registry { apps: RegistryEntry[]; channels: RegistryEntry[] }
export type ReportTab = 'results' | 'audience' | 'distribution' | 'settings';
export const url = (path: string, loc: Locale) => esc(localPath(path, loc));
export const field = (label: string, control: string) => `<label class="field"><span>${esc(label)}</span>${control}</label>`;
export const hidden = (name: string, value: string) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
export const select = (name: string, choices: [string, string][], selected: string) =>
  `<select name="${esc(name)}">${choices.map(([value, label]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
export const tags = (s: string) => s.split(',').filter(Boolean);
export const tagChoices = (items: RegistryEntry[]): [string, string][] => items.map(x => [x.slug, x.name]);
export const reportPath = (id: string, tab: ReportTab) => '/admin/p/' + encodeURIComponent(id) + '?tab=' + tab;
export const back = (loc: Locale) => `<a class="back" href="${url('/admin', loc)}">‹ ${words(loc)('工作台', 'Workspace')}</a>`;
export const metrics = (items: [string, number][], loc: Locale) =>
  `<div class="metrics" style="--columns:${items.length}">${items.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v.toLocaleString(loc)}</b></div>`).join('')}</div>`;
export const statusBadge = (p: Pick<PollRow, 'status' | 'close_at'>, loc: Locale) => {
  const l = words(loc);
  const label = p.status === 'draft' ? l('草稿', 'Draft') : p.status === 'closed' ? l('已截止', 'Closed') :
    isClosed(p) ? l('已到期', 'Expired') : l('进行中', 'Open');
  return `<span class="status${p.status === 'open' && !isClosed(p) ? ' open' : ''}">${label}</span>`;
};

const messages: Record<string, [string, string]> = {
  saved: ['问卷设置已保存。', 'Poll settings saved.'],
  closed: ['问卷已截止收集。', 'The poll is closed.'],
  opened: ['问卷已重新开放。', 'The poll is open again.'],
  deleted: ['问卷及其答卷已删除。', 'The poll and its responses were deleted.'],
  tag_saved: ['标签已保存。', 'Tag saved.'],
  tag_removed: ['标签已移除。', 'Tag removed.'],
  tag_in_use: ['仍有问卷使用该标签。请先在问卷设置中移除它。', 'A poll still uses this tag. Remove it from poll settings first.'],
  invalid_tag: ['请填写有效的标识和显示名。标识支持小写字母、数字、下划线和连字符。', 'Enter a display name and a slug using lowercase letters, digits, underscores or hyphens.'],
  bad_deadline: ['请选择有效的未来截止日期，或清空日期以长期开放。', 'Choose a valid future closing date or clear the date to keep the poll open.'],
  invalid_settings: ['请检查标题、强调色及标签。每组最多 8 个，统计维度仅支持小写字母、数字和下划线。', 'Check the title, accent, and tags. Each group allows up to 8 entries. Analytics keys accept lowercase letters, digits and underscores.'],
  anchor_saved: ['商店锚点已保存，已按最新渠道请求占比更新活跃估算。', 'Store anchors saved. Active estimates now reflect current channel request shares.'],
  anchor_cleared: ['已清空该应用的商店锚点，当前仅展示渠道请求量与占比。', 'Store anchors cleared. Showing raw channel request shares only.'],
  invalid_anchor: ['请检查锚点参数：应用需已注册、Opt-in 比例需在 0–100% 之间、活跃数需为非负整数且双锚点渠道不能相同。', 'Check anchor settings: select a registered app, use an opt-in percentage between 0 and 100, non-negative active counts, and distinct anchor channels.'],
};
export function notice(code: string | undefined, loc: Locale) {
  if (!code || !Object.hasOwn(messages, code)) return '';
  const bad = ['tag_in_use', 'invalid_tag', 'bad_deadline', 'invalid_settings', 'invalid_anchor'].includes(code);
  return `<p class="notice ws-notice${bad ? ' ws-error' : ''}" role="${bad ? 'alert' : 'status'}">${words(loc)(...messages[code])}</p>`;
}

export function loginFormRaw(loc: Locale, error: string, next: string) {
  const l = words(loc);
  return `<section class="login panel"><span class="seal" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg></span>
    <div class="heading"><h1>${l('进入管理工作台', 'Sign in to the workspace')}</h1><p>${l('使用管理员密钥查看答卷报告和管理问卷。', 'Use your admin key to review responses and manage polls.')}</p></div>
    <form method="post" action="${url('/admin/login', loc)}">${hidden('next', next)}
    ${field(l('管理员密钥', 'Admin key'), '<input name="password" type="password" required autocomplete="current-password" spellcheck="false">')}
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
    <button class="btn primary">${l('进入工作台', 'Sign in')} →</button></form></section>`;
}

export function registryHtml(loc: Locale, registry: Registry, message?: string) {
  const l = words(loc);
  const column = (kind: 'app' | 'channel', list: RegistryEntry[]) => `<section class="panel"><h2>${kind === 'app' ? l('应用', 'Apps') : l('渠道', 'Channels')}</h2>
    <ul class="registry">${list.map(x => `<li><div><b>${esc(x.name)}</b><code>${esc(x.slug)}</code></div>
      <form method="post" action="${url('/admin/registry/delete', loc)}" data-confirm="${esc(l('移除标签「' + x.name + '」？', 'Remove the tag “' + x.name + '”?'))}">
      ${hidden('kind', kind)}${hidden('slug', x.slug)}<button class="text-btn">${l('移除', 'Remove')}</button></form></li>`).join('') || `<li>${l('暂无标签', 'No tags yet')}</li>`}</ul>
    <form method="post" action="${url('/admin/registry/add', loc)}">${hidden('kind', kind)}
    ${field(l('标识', 'Slug'), '<input name="slug" maxlength="32" required pattern="[a-z0-9_\\-]{1,32}" placeholder="beta" autocapitalize="none" spellcheck="false">')}
    ${field(l('显示名', 'Display name'), '<input name="name" maxlength="32" required>')}
    <button class="btn">${l('添加标签', 'Add tag')}</button></form></section>`;
  return `${back(loc)}<div class="heading"><h1>${l('应用与渠道标签', 'App and channel tags')}</h1><p>${l('这些标签决定哪些应用和渠道可以发现一份问卷。', 'These tags determine which apps and channels can discover a poll.')}</p></div>
    ${notice(message, loc)}<div class="reg-grid">${column('app', registry.apps)}${column('channel', registry.channels)}</div>`;
}

export function dashboardHtml(loc: Locale, f: PollFilters, page: Awaited<ReturnType<typeof adminListPolls>>, stats: DashboardStats, reg: Registry, message?: string) {
  const l = words(loc), all: [string, string] = ['', l('全部', 'All')];
  const filtersActive = Boolean(f.search || f.status || f.visibility || f.app || f.channel);
  const title = (p: PollRow) => esc(pick(loc, p.title, p.title_en));
  const pagePath = (n: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (k !== 'page' && v) params.set(k, String(v));
    if (n !== 1) params.set('page', String(n));
    return url('/admin?' + params, loc);
  };
  const pager = (n: number, text: string) => n < 1 || n > page.pages ? `<button class="btn small" disabled>${text}</button>` : `<a class="btn small" href="${pagePath(n)}">${text}</a>`;
  const rows = page.polls.map(p => `<tr><td><a class="row-title" href="${url(reportPath(p.id, 'results'), loc)}">${title(p)}</a>
    <small>${p.visibility === 'listed' ? l('已收录', 'Listed') : l('凭链接参与', 'By link')} · ${fmtDate(p.created_at, loc)}</small></td><td>${statusBadge(p, loc)}</td><td>${p.response_count.toLocaleString(loc)}</td>
    <td><a class="icon-btn" href="${url(reportPath(p.id, 'results'), loc)}" aria-label="${l('打开报告', 'Open report')} · ${title(p)}">›</a></td></tr>`).join('');
  return `<div class="title-row"><div class="heading"><h1>${l('管理工作台', 'Workspace')}</h1></div><div class="actions">
    <a class="btn" href="${url('/admin/apps', loc)}">${l('应用活度', 'App activity')}</a><a class="btn" href="${url('/admin/registry', loc)}">${l('标签维护', 'Tag registry')}</a><a class="btn primary" href="${url('/admin/new', loc)}">＋ ${l('后台建卷', 'Create poll')}</a></div></div>
    ${notice(message, loc)}${metrics([[l('收到的答卷', 'Total responses'), stats.totalResponses], [l('今日答卷', 'Responses today'), stats.todayResponses], [l('进行中', 'Open polls'), stats.activePolls], [l('全部问卷', 'All polls'), stats.totalPolls]], loc)}
    <section class="panel"><div class="section-head"><h2>${l('问卷管理', 'Manage polls')}</h2><form method="post" action="${url('/admin/logout', loc)}"><button class="text-btn">${l('退出登录', 'Sign out')}</button></form></div>
    <form method="get" action="/admin">${hidden('lang', loc)}<div class="filters">
    ${field(l('搜索', 'Search'), `<input type="search" name="search" maxlength="100" value="${esc(f.search)}" placeholder="${l('问卷标题或 ID', 'Poll title or ID')}">`)}
    ${field(l('状态', 'Status'), select('status', [all, ['open', l('进行中', 'Open')], ['closed', l('已截止', 'Closed')], ['expired', l('已到期', 'Expired')]], f.status))}
    ${field(l('收录', 'Visibility'), select('visibility', [all, ['listed', l('已收录', 'Listed')], ['unlisted', l('未收录', 'Unlisted')]], f.visibility))}</div>
    <details class="extra-filters"${f.app || f.channel ? ' open' : ''}><summary>${l('应用与渠道筛选', 'Filter by app or channel')}</summary><div class="two-fields">
    ${field(l('应用', 'App'), select('app', [all, ...tagChoices(reg.apps)], f.app))}${field(l('渠道', 'Channel'), select('channel', [all, ...tagChoices(reg.channels)], f.channel))}</div></details>
    <div class="ws-filter-actions"><button class="btn small">${l('应用筛选', 'Apply filters')}</button>${filtersActive ? `<a class="text-btn" href="${url('/admin', loc)}">${l('清除筛选', 'Clear filters')}</a>` : ''}</div></form>
    ${rows ? `<div class="table-frame"><table class="desk-table"><thead><tr><th>${l('问卷', 'Poll')}</th><th>${l('状态', 'Status')}</th><th>${l('答卷', 'Responses')}</th><th><span class="sr">${l('查看', 'View')}</span></th></tr></thead><tbody>${rows}</tbody></table></div>` :
      `<div class="empty">${filtersActive ? l('没有匹配的问卷', 'No matching polls') : l('还没有问卷', 'No polls yet')}<a class="text-btn" href="${url(filtersActive ? '/admin' : '/admin/new', loc)}">${filtersActive ? l('清除筛选', 'Clear filters') : l('创建第一份问卷', 'Create your first poll')}</a></div>`}
    <nav class="pager" aria-label="${l('问卷分页', 'Poll pages')}"><span>${page.count} ${l('份问卷', page.count === 1 ? 'poll' : 'polls')} · ${page.page} / ${page.pages}</span><div>${pager(page.page - 1, l('上一页', 'Previous'))}${pager(page.page + 1, l('下一页', 'Next'))}</div></nav></section>`;
}

export function detailHtml(loc: Locale, poll: PollRow, tab: ReportTab, content: string, message?: string) {
  const l = words(loc);
  const sections: [ReportTab, string][] = [['results', l('结果', 'Results')], ['audience', l('受众', 'Audience')], ['distribution', l('分发', 'Distribution')], ['settings', l('设置', 'Settings')]];
  return `${back(loc)}<div class="title-row"><div class="heading"><h1>${esc(pick(loc, poll.title, poll.title_en))}</h1></div><a class="text-btn" href="${url('/p/' + poll.id, loc)}">${l('查看公开页', 'Open public poll')} ↗</a></div>
    <div class="meta">${statusBadge(poll, loc)}<span>${poll.visibility === 'listed' ? l('已收录', 'Listed') : l('未收录', 'Unlisted')}</span><span>ID · ${esc(poll.id)}</span>${poll.close_at ? `<span>${l('截止日期', 'Closes')} · ${fmtDate(poll.close_at, loc)}</span>` : ''}</div>
    <nav class="tabs" aria-label="${l('问卷管理', 'Poll management')}">${sections.map(([k, label]) => `<a href="${url(reportPath(poll.id, k), loc)}"${tab === k ? ' class="current" aria-current="page"' : ''}>${label}</a>`).join('')}</nav>${notice(message, loc)}${content}`;
}

export const dateValue = (timestamp: number | null) => timestamp && Number.isSafeInteger(timestamp) && Math.abs(timestamp) <= MAX_DATE_SECONDS
  ? new Date(timestamp * 1000).toISOString().slice(0, 10) : '';

export function settingsHtml(loc: Locale, p: PollRow, reg: Registry) {
  const l = words(loc), base = '/admin/polls/' + p.id;
  const checks = (kind: 'apps' | 'channels', title: string) => {
    const selected = tags(p[kind]), list = [...reg[kind]];
    for (const slug of selected) if (!list.some(x => x.slug === slug)) list.push({ slug, name: slug });
    return `<fieldset class="ws-checks"><legend>${title}</legend><div class="tagset">${list.map(x => `<label class="tag"><input type="checkbox" name="${kind}" value="${esc(x.slug)}"${selected.includes(x.slug) ? ' checked' : ''}>${esc(x.name)}</label>`).join('') || `<span class="hint">${l('暂无标签', 'No tags yet')}</span>`}</div></fieldset>`;
  };
  const open = p.status === 'open' && !isClosed(p), expired = !!p.close_at && p.close_at <= Math.floor(Date.now() / 1000);
  return `<form method="post" action="${url(base + '/meta', loc)}">${hidden('formVersion', '2')}<section class="panel" id="poll-publishing"><h2>${l('发布与显示', 'Publishing and appearance')}</h2>
    ${field(l('英文标题', 'English title'), `<input name="titleEn" value="${esc(p.title_en)}" maxlength="80">`)}
    <div class="two-fields">${field(l('问卷强调色', 'Poll accent'), `<input name="accent" type="color" value="${esc(p.accent || '#f8c91c')}">`)}
    ${field(l('截止日期（UTC 当日结束）', 'Closing date (end of day, UTC)'), `<input type="date" name="deadline" value="${dateValue(p.close_at)}">`)}</div>
    <label class="checkline"><input type="checkbox" name="listed" value="1"${p.visibility === 'listed' ? ' checked' : ''}>${l('收录到问卷广场', 'List on Explore')}</label></section>
    <section class="panel" id="app-targeting"><h2>${l('应用与渠道', 'Apps and channels')}</h2>${checks('apps', l('应用', 'Apps'))}${checks('channels', l('渠道', 'Channels'))}
    ${field(l('统计维度白名单', 'Allowed analytics dimensions'), `<input name="extraKeys" value="${esc(p.extra_keys)}" maxlength="263" placeholder="app,channel" spellcheck="false">`)}
    <p class="field-note">${l('用逗号分隔，最多 8 个。请仅使用匿名分类标签。', 'Separate up to 8 keys with commas. Use anonymous categories.')} ${t(loc, 'appSourceKeys')}</p>
    <a class="text-btn" href="${url('/admin/registry', loc)}">${l('维护标签', 'Manage tags')} →</a></section>
    <button class="btn primary">${l('保存设置', 'Save settings')}</button></form>
    <section class="panel lifecycle" id="poll-lifecycle"><h2>${l('问卷管理', 'Poll lifecycle')}</h2>
    <div class="ws-lifecycle"><form method="post" action="${url(base + (open ? '/close' : '/open'), loc)}" data-confirm="${l(open ? '确认截止收集答卷？' : '确认重新开放问卷？', open ? 'Close this poll to new responses?' : 'Reopen this poll to new responses?')}">
    ${!open && expired ? field(l('新的截止日期（可留空，UTC）', 'New closing date (optional, UTC)'), '<input type="date" name="deadline">') : ''}
    <button class="btn">${open ? l('截止收集', 'Close poll') : l('重新开放', 'Reopen poll')}</button></form>
    <a class="btn" href="${url('/admin/new?copy=' + p.id, loc)}">${l('复制为新问卷', 'Duplicate poll')}</a>
    <form method="post" action="${url(base + '/delete', loc)}" data-confirm="${esc(l('永久删除「' + p.title + '」及其所有答卷？此操作无法撤销。', 'Permanently delete “' + pick(loc, p.title, p.title_en) + '” and all its responses? This cannot be undone.'))}"><button class="btn danger">${l('删除问卷', 'Delete poll')}</button></form></div></section>`;
}
