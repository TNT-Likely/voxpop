import type { PollRow } from '../types';
import type { adminListPolls, AppActivityReport, AppBucketFilter, DashboardStats, PollFilters, RegistryEntry } from '../lib/db';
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

export function appActivityHtml(
  loc: Locale,
  report: AppActivityReport,
  reg: Registry,
  filters: { app: string; channel: string; os: string; days: number; bucket: AppBucketFilter },
  message?: string
) {
  const l = words(loc);
  const { app: selectedApp, channel: selectedChannel, os: selectedOs, days, bucket } = filters;
  const appNames = new Map(reg.apps.map(x => [x.slug, x.name]));
  const channelNames = new Map(reg.channels.map(x => [x.slug, x.name]));
  const fmtLambda = (v: number | null) => (v !== null ? v.toFixed(2) + 'x' : '—');
  const fmtNum = (v: number | null) => (v !== null ? v.toLocaleString(loc) : '—');
  const fmtDelta = (pct: number | null) => {
    if (pct === null) return '';
    const cls = pct > 0 ? 'delta-up' : pct < 0 ? 'delta-down' : 'delta-flat';
    const sign = pct > 0 ? '+' : '';
    return `<em class="kpi-delta ${cls}">${sign}${pct}%</em>`;
  };
  const bar = (label: string, primary: number, percent: number, secondary?: string) =>
    `<div class="result-row"><div><span>${esc(label)}</span><small>${primary.toLocaleString(loc)} · ${percent}%${secondary ? ' · ' + esc(secondary) : ''}</small></div><div class="track"><i style="width:${Math.min(percent, 100)}%"></i></div></div>`;

  const buildPath = (basePath: string, override: Partial<typeof filters> = {}) => {
    const next = { ...filters, ...override };
    const p = new URLSearchParams();
    if (next.app) p.set('app', next.app);
    if (next.os) p.set('os', next.os);
    if (next.channel) p.set('channel', next.channel);
    if (next.days !== 7) p.set('days', String(next.days));
    if (next.bucket === 'all') p.set('bucket', 'all');
    const q = p.toString();
    return url(basePath + (q ? '?' + q : ''), loc);
  };
  const osLabel = (k: string) => k === 'Other' ? l('其他', 'Other') : k;
  const chLabel = (k: string) => k === 'unknown' ? l('未标渠道', 'No channel') : (channelNames.get(k) ?? k);
  const date = (d: string) => fmtDate(Date.parse(d + 'T00:00:00Z') / 1000, loc, true);

  const dauCal = report.dauCalibration;
  const wauCal = report.wauCalibration;
  const mauCal = report.mauCalibration;
  const hasDauCal = dauCal.mode !== 'none';
  const hasWauCal = wauCal.mode !== 'none';
  const hasMauCal = mauCal.mode !== 'none';
  const hasAnyAnchor = Boolean(
    report.anchor && (
      report.anchor.iosDau || report.anchor.iosWau || report.anchor.iosMau ||
      report.anchor.androidDau || report.anchor.androidWau || report.anchor.androidMau
    )
  );

  // Platform ratio: prefer calibrated DAU ratio when dual-anchor calibrated, otherwise pure clean request ratio
  const iosEntry = report.osBreakdown.find(x => x.key === 'iOS');
  const androidEntry = report.osBreakdown.find(x => x.key === 'Android');
  const iosHitsSum = iosEntry?.hits ?? 0;
  const androidHitsSum = androidEntry?.hits ?? 0;
  const mobileHitsTotal = iosHitsSum + androidHitsSum;
  const reqRatioText = mobileHitsTotal
    ? `${Math.round(iosHitsSum * 100 / mobileHitsTotal)} : ${Math.round(androidHitsSum * 100 / mobileHitsTotal)}`
    : '—';
  const calMobileDau = (dauCal.scopedIos ?? 0) + (dauCal.scopedAndroid ?? 0);
  const activeRatioText = hasDauCal && calMobileDau > 0
    ? `${Math.round((dauCal.scopedIos ?? 0) * 100 / calMobileDau)} : ${Math.round((dauCal.scopedAndroid ?? 0) * 100 / calMobileDau)}`
    : reqRatioText;

  const scopeParts = [
    selectedApp ? (appNames.get(selectedApp) ?? selectedApp) : l('全部应用', 'All apps'),
    selectedOs ? osLabel(selectedOs) : '',
    selectedChannel ? chLabel(selectedChannel) : '',
    bucket === 'all' ? l('全部请求（含旧版）', 'All requests (incl. legacy)') : l('仅新版 3h 请求', 'Clean 3h requests'),
    `${days} ${l('天', 'days')}`,
  ].filter(Boolean);

  const legacyPct = (report.totalHits + report.legacyHits) > 0
    ? Math.round((report.legacyHits * 100) / (report.totalHits + report.legacyHits))
    : 0;
  const bucketNotice = bucket === 'all' && report.legacyHits > 0
    ? `<p class="notice ws-notice">${l(
        `当前视图合并了 ${report.legacyHits.toLocaleString(loc)} 次旧版（30 分钟节流）请求，不同渠道版本升级速度差异会放大旧版渠道占比；建议切回「仅新版 3h」以保持同口径反推。`,
        `Including ${report.legacyHits.toLocaleString(loc)} legacy (30m throttle) hits may bias channel ratios when platforms upgrade at different speeds. Switch back to Clean 3h for matched-rate estimation.`
      )}</p>`
    : '';

  // KPI cards
  const dauRangeSub = dauCal.range
    ? l(`参考区间 ${dauCal.range[0].toLocaleString(loc)}～${dauCal.range[1].toLocaleString(loc)}`, `Band ${dauCal.range[0].toLocaleString(loc)}–${dauCal.range[1].toLocaleString(loc)}`)
    : dauCal.mode === 'ios' && report.anchor && report.anchor.iosOptInPct < 100
      ? l(`iOS Opt-in ${report.anchor.iosOptInPct}% → 全量 ${fmtNum(dauCal.fullIosAnchor)}`, `Opt-in ${report.anchor.iosOptInPct}% → full ${fmtNum(dauCal.fullIosAnchor)}`)
      : '';
  const dauSub = hasDauCal
    ? [
        `iOS ${fmtNum(dauCal.scopedIos)} / Android ${fmtNum(dauCal.scopedAndroid)}`,
        dauRangeSub,
      ].filter(Boolean).join(' · ')
    : dauCal.missingAnchorHits
      ? l(`等待锚点渠道（${chLabel(dauCal.iosAnchorChannel)}）产生请求样本`, `Waiting for hits on anchor channel (${chLabel(dauCal.iosAnchorChannel)})`)
      : selectedApp
        ? l('在下方录入商店 DAU 锚点后自动反推', 'Enter a store DAU anchor below to estimate')
        : l('请先选择单个应用以启用锚点估算', 'Select a single app to enable anchor estimates');

  const wauSub = hasWauCal
    ? [
        `iOS ${fmtNum(wauCal.scopedIos)} / Android ${fmtNum(wauCal.scopedAndroid)}`,
        wauCal.range ? l(`区间 ${wauCal.range[0].toLocaleString(loc)}～${wauCal.range[1].toLocaleString(loc)}`, `Band ${wauCal.range[0].toLocaleString(loc)}–${wauCal.range[1].toLocaleString(loc)}`) : l(`近 7 天请求 ${report.rolling7dHits.toLocaleString(loc)}`, `7d hits ${report.rolling7dHits.toLocaleString(loc)}`),
      ].join(' · ')
    : wauCal.missingAnchorHits
      ? l('近 7 天参考窗口尚无锚点渠道请求', 'No anchor-channel hits in the 7d window yet')
      : l(`近 7 天有效请求 ${report.rolling7dHits.toLocaleString(loc)}`, `7d hits ${report.rolling7dHits.toLocaleString(loc)}`);

  const mauSub = hasMauCal
    ? [
        report.stickinessPct !== null ? l(`黏性 DAU/MAU ${report.stickinessPct}%`, `DAU/MAU ${report.stickinessPct}%`) : `iOS ${fmtNum(mauCal.scopedIos)} / Android ${fmtNum(mauCal.scopedAndroid)}`,
        mauCal.range ? l(`区间 ${mauCal.range[0].toLocaleString(loc)}～${mauCal.range[1].toLocaleString(loc)}`, `Band ${mauCal.range[0].toLocaleString(loc)}–${mauCal.range[1].toLocaleString(loc)}`) : l(`近 30 天请求 ${report.rolling30dHits.toLocaleString(loc)}`, `30d hits ${report.rolling30dHits.toLocaleString(loc)}`),
      ].join(' · ')
    : mauCal.missingAnchorHits
      ? l('近 30 天参考窗口尚无锚点渠道请求', 'No anchor-channel hits in the 30d window yet')
      : l(`近 30 天有效请求 ${report.rolling30dHits.toLocaleString(loc)}`, `30d hits ${report.rolling30dHits.toLocaleString(loc)}`);

  const lambdaMain = hasDauCal
    ? (dauCal.mode === 'dual'
        ? `iOS ${fmtLambda(dauCal.lambdaIos)} · And ${fmtLambda(dauCal.lambdaAndroid)}`
        : fmtLambda(dauCal.lambdaIos ?? dauCal.lambdaAndroid))
    : hasMauCal
      ? l(`月系数 ${fmtLambda(mauCal.lambdaIos ?? mauCal.lambdaAndroid)}`, `30d ${fmtLambda(mauCal.lambdaIos ?? mauCal.lambdaAndroid)}`)
      : '—';
  const lambdaSub = dauCal.mode === 'dual' && dauCal.lambdaIos && dauCal.lambdaAndroid
    ? l(
        `双锚点校准 · 安卓/iOS 频次比 ${Math.round((dauCal.lambdaAndroid / dauCal.lambdaIos) * 100)}%（参考 ${dauCal.refDays} 天）`,
        `Dual-anchor · Android/iOS rate ${Math.round((dauCal.lambdaAndroid / dauCal.lambdaIos) * 100)}% (${dauCal.refDays}d ref)`
      )
    : hasDauCal
      ? l(`单锚点日均请求/活跃（参考 ${dauCal.refDays} 天）`, `Single-anchor hits/active/day (${dauCal.refDays}d ref)`)
      : l('配置商店活跃锚点后自动标定', 'Calibrated once store anchor is saved');

  const reqSub = [
    l(`今日 ${report.todayHits.toLocaleString(loc)} · 昨日 ${report.yesterdayHits.toLocaleString(loc)}`, `Today ${report.todayHits.toLocaleString(loc)} · Yesterday ${report.yesterdayHits.toLocaleString(loc)}`),
    report.legacyHits > 0 && bucket === 'clean'
      ? l(`已隔离旧版 ${report.legacyHits.toLocaleString(loc)} (${legacyPct}%)`, `Isolated legacy ${report.legacyHits.toLocaleString(loc)} (${legacyPct}%)`)
      : '',
  ].filter(Boolean).join(' · ');

  const kpiCards = `
    <div class="kpi-grid">
      <div class="kpi-card"><span>${l(`估算日均 DAU (${days}天)`, `Est. avg DAU (${days}d)`)}</span><b>${fmtNum(dauCal.scopedTotal)} ${fmtDelta(report.dauDeltaPct)}</b><small class="kpi-sub">${esc(dauSub)}</small></div>
      <div class="kpi-card"><span>${l('估算周活 (WAU · 7天)', 'Est. WAU (7d)')}</span><b>${fmtNum(wauCal.scopedTotal)}</b><small class="kpi-sub">${esc(wauSub)}</small></div>
      <div class="kpi-card"><span>${l('估算月活 (MAU · 30天)', 'Est. MAU (30d)')}</span><b>${fmtNum(mauCal.scopedTotal)}</b><small class="kpi-sub">${esc(mauSub)}</small></div>
      <div class="kpi-card"><span>${l('iOS : Android 占比', 'iOS : Android split')}</span><b>${esc(activeRatioText)}</b><small class="kpi-sub">${hasDauCal && dauCal.mode === 'dual' ? l(`原始请求比 ${reqRatioText} · 已双锚点校准`, `Raw hits ${reqRatioText} · dual-calibrated`) : l(`按同口径请求占比（iOS ${iosHitsSum.toLocaleString(loc)} / And ${androidHitsSum.toLocaleString(loc)}）`, `By matched requests (iOS ${iosHitsSum.toLocaleString(loc)} / And ${androidHitsSum.toLocaleString(loc)})`)}</small></div>
      <div class="kpi-card"><span>${l(`有效请求量 (${days}天)`, `Discovery hits (${days}d)`)}</span><b>${report.totalHits.toLocaleString(loc)} ${fmtDelta(report.hitsDeltaPct)}</b><small class="kpi-sub">${esc(reqSub)}</small></div>
      <div class="kpi-card"><span>${l('标定请求系数 λ', 'Calibrated rate λ')}</span><b>${esc(lambdaMain)}</b><small class="kpi-sub">${esc(lambdaSub)}</small></div>
    </div>`;

  // Store anchor calibration panel
  const anchor = report.anchor;
  const iosAnchorDefault = anchor?.iosChannel || 'appstore';
  const andAnchorDefault = anchor?.androidChannel || 'googleplay';
  const channelOptions: [string, string][] = [...tagChoices(reg.channels)];
  for (const slug of [iosAnchorDefault, andAnchorDefault]) {
    if (slug && !channelOptions.some(([k]) => k === slug)) channelOptions.push([slug, slug]);
  }
  const anchorSummary = hasAnyAnchor
    ? l(
        `已配置锚点 · ${chLabel(iosAnchorDefault)} (Opt-in ${anchor!.iosOptInPct}%)${anchor!.androidDau || anchor!.androidWau || anchor!.androidMau ? ` + ${chLabel(andAnchorDefault)} 双锚点` : ''} · 更新于 ${fmtDate(anchor!.updatedAt, loc)}`,
        `Anchors active · ${chLabel(iosAnchorDefault)} (Opt-in ${anchor!.iosOptInPct}%)${anchor!.androidDau || anchor!.androidWau || anchor!.androidMau ? ` + ${chLabel(andAnchorDefault)} dual` : ''} · Updated ${fmtDate(anchor!.updatedAt, loc)}`
      )
    : l('配置商店真实活跃锚点（App Store Connect / Google Play）', 'Configure store active anchors (App Store Connect / Google Play)');

  const anchorPanel = selectedApp
    ? `<section class="panel" id="anchor-calibration">
        <details class="anchor-details"${hasAnyAnchor ? '' : ' open'}>
          <summary class="anchor-summary"><span>${esc(anchorSummary)}</span></summary>
          <p class="hint anchor-hint">${l(
            'App Store Connect 的「活跃设备」仅包含同意共享分析的用户（Opt-in，通常约 25%–35%，可在 ASC 报表顶部查看），填写比例后会自动折算为全量 iOS 活跃；可选填入 Google Play 活跃数独立标定安卓系数 λ，用来更精准地反推官网 APK。',
            'App Store Connect Active Devices only counts opted-in users (typically 25–35%, shown at the top of ASC analytics). Enter that percentage to scale to full iOS active users. Optionally add Google Play counts to calibrate Android separately and narrow the APK estimate.'
          )}</p>
          <form method="post" action="${url('/admin/apps/anchor', loc)}" class="anchor-form">
            ${hidden('lang', loc)}${hidden('app', selectedApp)}
            ${hidden('filterOs', selectedOs)}${hidden('filterChannel', selectedChannel)}
            ${hidden('filterDays', String(days))}${hidden('filterBucket', bucket)}
            <div class="anchor-block">
              <h3>${l('主锚点 · iOS（App Store Connect）', 'Primary anchor · iOS (App Store Connect)')}</h3>
              <div class="anchor-grid">
                ${field(l('锚定渠道', 'Anchor channel'), select('iosChannel', channelOptions, iosAnchorDefault))}
                ${field(l('共享分析比例 Opt-in (%)', 'Opt-in rate (%)'), `<input name="iosOptInPct" type="number" min="1" max="100" step="0.1" value="${esc(anchor ? anchor.iosOptInPct : 100)}" placeholder="31">`)}
                ${field(l('日均活跃 (DAU)', 'Avg daily active (DAU)'), `<input name="iosDau" type="number" min="0" step="1" value="${anchor?.iosDau ? anchor.iosDau : ''}" placeholder="0">`)}
                ${field(l('近 7 天活跃 (WAU)', '7-day active (WAU)'), `<input name="iosWau" type="number" min="0" step="1" value="${anchor?.iosWau ? anchor.iosWau : ''}" placeholder="0">`)}
                ${field(l('近 30 天活跃 (MAU)', '30-day active (MAU)'), `<input name="iosMau" type="number" min="0" step="1" value="${anchor?.iosMau ? anchor.iosMau : ''}" placeholder="0">`)}
              </div>
            </div>
            <div class="anchor-block">
              <h3>${l('双锚点校准 · Android（Google Play，可选）', 'Dual-anchor calibration · Android (Google Play, optional)')}</h3>
              <div class="anchor-grid anchor-grid-4">
                ${field(l('锚定渠道', 'Anchor channel'), select('androidChannel', channelOptions, andAnchorDefault))}
                ${field(l('日均活跃 (DAU)', 'Avg daily active (DAU)'), `<input name="androidDau" type="number" min="0" step="1" value="${anchor?.androidDau ? anchor.androidDau : ''}" placeholder="0">`)}
                ${field(l('近 7 天活跃 (WAU)', '7-day active (WAU)'), `<input name="androidWau" type="number" min="0" step="1" value="${anchor?.androidWau ? anchor.androidWau : ''}" placeholder="0">`)}
                ${field(l('近 30 天活跃 (MAU)', '30-day active (MAU)'), `<input name="androidMau" type="number" min="0" step="1" value="${anchor?.androidMau ? anchor.androidMau : ''}" placeholder="0">`)}
              </div>
            </div>
            <div class="anchor-footer">
              ${field(l('口径备注（可选）', 'Reference note (optional)'), `<input name="note" maxlength="120" value="${esc(anchor?.note || '')}" placeholder="${l('例如：ASC 2026-12 Opt-in 31%', 'e.g. ASC Dec 2026, 31% opt-in')}">`)}
              <div class="actions">
                <button class="btn primary" type="submit">${l('保存并重算', 'Save & calibrate')}</button>
                ${hasAnyAnchor ? `<button class="btn" type="submit" name="action" value="clear">${l('清空锚点', 'Clear anchors')}</button>` : ''}
              </div>
            </div>
          </form>
        </details>
      </section>`
    : `<section class="panel" id="anchor-calibration">
        <div class="section-head"><h2>${l('商店锚点反推活跃规模', 'Store-anchor active estimation')}</h2></div>
        <p class="hint">${l('锚点校准按单个应用独立维护。点击下方应用进入专属视图，填入 App Store Connect（及可选 Google Play）真实活跃数即可反推全渠道 DAU / WAU / MAU：', 'Anchor calibration is stored per app. Pick an app below to enter App Store Connect (and optional Google Play) active counts and estimate DAU / WAU / MAU across all channels:')}</p>
        <div class="pill-bar">${reg.apps.map(a => `<a class="btn small" href="${buildPath('/admin/apps', { app: a.slug })}">${esc(a.name)} →</a>`).join('')}</div>
      </section>`;

  // Dual-anchor calibration strip (shown when any period is in dual mode)
  const dualNotes: string[] = [];
  if (dauCal.mode === 'dual' && dauCal.range) {
    dualNotes.push(l(
      `DAU 双锚点 ${fmtNum(dauCal.appTotal)} vs 仅 iOS 单锚点 ${fmtNum(dauCal.singleAnchorAppTotal)}（区间 ${dauCal.range[0].toLocaleString(loc)}～${dauCal.range[1].toLocaleString(loc)}）`,
      `DAU dual ${fmtNum(dauCal.appTotal)} vs iOS-only ${fmtNum(dauCal.singleAnchorAppTotal)} (band ${dauCal.range[0].toLocaleString(loc)}–${dauCal.range[1].toLocaleString(loc)})`
    ));
  }
  if (wauCal.mode === 'dual' && wauCal.range) {
    dualNotes.push(l(
      `WAU 双锚点 ${fmtNum(wauCal.appTotal)} vs 仅 iOS 单锚点 ${fmtNum(wauCal.singleAnchorAppTotal)}（区间 ${wauCal.range[0].toLocaleString(loc)}～${wauCal.range[1].toLocaleString(loc)}）`,
      `WAU dual ${fmtNum(wauCal.appTotal)} vs iOS-only ${fmtNum(wauCal.singleAnchorAppTotal)} (band ${wauCal.range[0].toLocaleString(loc)}–${wauCal.range[1].toLocaleString(loc)})`
    ));
  }
  if (mauCal.mode === 'dual' && mauCal.range) {
    dualNotes.push(l(
      `MAU 双锚点 ${fmtNum(mauCal.appTotal)} vs 仅 iOS 单锚点 ${fmtNum(mauCal.singleAnchorAppTotal)}（区间 ${mauCal.range[0].toLocaleString(loc)}～${mauCal.range[1].toLocaleString(loc)}）`,
      `MAU dual ${fmtNum(mauCal.appTotal)} vs iOS-only ${fmtNum(mauCal.singleAnchorAppTotal)} (band ${mauCal.range[0].toLocaleString(loc)}–${mauCal.range[1].toLocaleString(loc)})`
    ));
  }
  const calibrationBandHtml = dualNotes.length
    ? `<p class="anchor-band">${l('双锚点交叉校验：', 'Dual-anchor cross-check: ')}${esc(dualNotes.join(' · '))}</p>`
    : '';

  // Daily trend chart & table
  const maxDayPrimary = hasDauCal
    ? Math.max(1, ...report.days.map(d => d.estDau ?? 0))
    : Math.max(1, ...report.days.map(d => d.iosHits));
  const maxDaySecondary = hasDauCal
    ? Math.max(1, ...report.days.map(d => d.totalHits))
    : Math.max(1, ...report.days.map(d => d.androidHits));

  const dayRows = [...report.days].reverse().map(d => {
    const mob = d.iosHits + d.androidHits;
    const split = mob > 0 ? `${Math.round(d.iosHits * 100 / mob)}:${Math.round(d.androidHits * 100 / mob)}` : '—';
    const dayLabel = date(d.day) + (d.isToday ? ` <span class="tag-badge">${l('今日', 'Today')}</span>` : '');
    if (hasDauCal) {
      return `<tr><th scope="row">${dayLabel}</th><td>${fmtNum(d.estDau)}</td><td>${fmtNum(d.iosEstDau)}</td><td>${fmtNum(d.androidEstDau)}</td><td>${d.totalHits.toLocaleString(loc)}</td><td>${split}</td></tr>`;
    }
    return `<tr><th scope="row">${dayLabel}</th><td>${d.totalHits.toLocaleString(loc)}</td><td>${d.iosHits.toLocaleString(loc)}</td><td>${d.androidHits.toLocaleString(loc)}</td><td>${split}</td><td>${d.legacyHits.toLocaleString(loc)}</td></tr>`;
  }).join('');

  // Monthly & weekly series
  const maxMonthVal = hasMauCal
    ? Math.max(1, ...report.monthlySeries.map(m => m.estActive ?? 0))
    : Math.max(1, ...report.monthlySeries.map(m => m.hits));
  const maxWeekVal = hasWauCal
    ? Math.max(1, ...report.weeklySeries.map(w => w.estActive ?? 0))
    : Math.max(1, ...report.weeklySeries.map(w => w.hits));

  const monthRows = [...report.monthlySeries].reverse().map(m => {
    const mob = m.iosHits + m.androidHits;
    const split = mob > 0 ? `${Math.round(m.iosHits * 100 / mob)}:${Math.round(m.androidHits * 100 / mob)}` : '—';
    const label = esc(m.period) + (m.isCurrent ? ` <span class="tag-badge">${l('本月', 'Now')}</span>` : '');
    return `<tr><th scope="row">${label}</th><td>${m.hits.toLocaleString(loc)}</td>${hasMauCal ? `<td>${fmtNum(m.estActive)}</td>` : ''}<td>${split}</td></tr>`;
  }).join('');

  const weekRows = [...report.weeklySeries].reverse().map(w => {
    const mob = w.iosHits + w.androidHits;
    const split = mob > 0 ? `${Math.round(w.iosHits * 100 / mob)}:${Math.round(w.androidHits * 100 / mob)}` : '—';
    const label = esc(w.period) + (w.isCurrent ? ` <span class="tag-badge">${l('本周', 'Now')}</span>` : '');
    return `<tr><th scope="row">${label}</th><td>${w.hits.toLocaleString(loc)}</td>${hasWauCal ? `<td>${fmtNum(w.estActive)}</td>` : ''}<td>${split}</td></tr>`;
  }).join('');

  const osRows = report.osBreakdown.map(x => {
    return `<tr><th scope="row">${esc(osLabel(x.key))}</th><td>${x.hits.toLocaleString(loc)}</td><td>${x.sharePct}%</td><td>${fmtNum(x.estDau)}</td><td>${fmtNum(x.estWau)}</td><td>${fmtNum(x.estMau)}</td></tr>`;
  }).join('');

  const chRows = report.channelBreakdown.map(x => {
    const badge = x.isAnchor === 'ios'
      ? ` <span class="tag-badge">${l('主锚点', 'Anchor')}</span>`
      : x.isAnchor === 'android'
        ? ` <span class="tag-badge">${l('双锚点', 'Dual')}</span>`
        : '';
    return `<tr><th scope="row">${esc(chLabel(x.key))}${badge}</th><td>${x.hits.toLocaleString(loc)}</td><td>${x.sharePct}%</td><td>${fmtNum(x.estDau)}</td><td>${fmtNum(x.estWau)}</td><td>${fmtNum(x.estMau)}</td></tr>`;
  }).join('');

  const pollRows = report.pollStats.map(p => {
    const rate = p.pageviews > 0 ? Math.round(p.responses * 100 / p.pageviews) + '%' : '—';
    const targetCh = p.channels
      ? p.channels.split(',').map(c => chLabel(c.trim())).join(' / ')
      : l('全渠道', 'All channels');
    return `<tr><th scope="row"><a class="row-title" href="${url(reportPath(p.id, 'results'), loc)}">${esc(p.title)}</a></th><td><span class="hint">${esc(targetCh)}</span></td><td>${statusBadge({ status: p.status as PollRow['status'], close_at: p.close_at }, loc)}</td><td>${p.pageviews.toLocaleString(loc)}</td><td>${p.responses.toLocaleString(loc)}</td><td>${rate}</td></tr>`;
  }).join('');

  const hasFilter = !!(selectedApp || selectedOs || selectedChannel);
  const showBucketToggle = report.legacyHits > 0 || bucket === 'all';

  return `${back(loc)}<div class="title-row"><div class="heading"><h1>${l('应用活跃估算与渠道分布', 'App activity & channel estimates')}</h1><p>${l('零设备 ID、零 IP 指纹：仅对投票发现接口按渠道统计纯聚合请求量，结合你在应用商店后台获取的真实活跃数反推整体 DAU / WAU / MAU。', 'Zero device IDs or IP fingerprints: aggregates pure per-channel discovery hits and combines them with your store-reported active anchors to estimate DAU, WAU and MAU.')}</p></div>
    <div class="ws-head-tools">
      <nav class="segments ws-segments" aria-label="${l('时间范围', 'Time period')}">${[7, 14, 30, 90].map(n => `<a href="${buildPath('/admin/apps', { days: n })}"${days === n ? ' aria-current="true"' : ''}>${n} ${l('天', 'd')}</a>`).join('')}</nav>
      ${showBucketToggle ? `<nav class="segments ws-segments" aria-label="${l('请求口径', 'Request bucket')}"><a href="${buildPath('/admin/apps', { bucket: 'clean' })}"${bucket === 'clean' ? ' aria-current="true"' : ''}>${l('仅新版 3h', 'Clean 3h')}</a><a href="${buildPath('/admin/apps', { bucket: 'all' })}"${bucket === 'all' ? ' aria-current="true"' : ''}>${l('全部', 'All')}</a></nav>` : ''}
      <a class="btn small" href="${buildPath('/admin/apps/export')}">${l('导出 CSV ↓', 'Export CSV ↓')}</a>
    </div></div>
    ${notice(message, loc)}${bucketNotice}
    <section class="panel"><form method="get" action="/admin/apps" class="ws-filter-form" data-auto-select>${hidden('lang', loc)}${days !== 7 ? hidden('days', String(days)) : ''}${bucket === 'all' ? hidden('bucket', 'all') : ''}
      ${field(l('应用', 'App'), select('app', [['', l('全部已注册应用', 'All apps')], ...tagChoices(reg.apps)], selectedApp))}
      ${field(l('平台', 'Platform'), select('os', [['', l('全部平台', 'All platforms')], ['iOS', 'iOS'], ['Android', 'Android']], selectedOs))}
      ${field(l('分发渠道', 'Channel'), select('channel', [['', l('全部渠道', 'All channels')], ...tagChoices(reg.channels)], selectedChannel))}
      <button class="btn small ws-apply">${l('应用筛选', 'Apply')}</button>${hasFilter ? `<a class="text-btn" href="${buildPath('/admin/apps', { app: '', os: '', channel: '' })}">${l('重置', 'Reset')}</a>` : ''}</form>
      ${kpiCards}${calibrationBandHtml}</section>
    ${anchorPanel}
    <section class="panel"><div class="section-head"><h2>${hasDauCal ? l('每日估算 DAU 与请求趋势（UTC）', 'Daily estimated DAU & requests (UTC)') : l('每日分平台请求趋势（UTC）', 'Daily discovery hits by platform (UTC)')}</h2><span class="hint">${esc(scopeParts.join(' · '))}</span></div>
      <p class="hint">${hasDauCal
        ? l('黄色为按锚点反推的每日估算 DAU，灰色为当日有效请求数；今日为进行中的自然日，将在 UTC 0 点后完整归档。', 'Gold bars show anchor-calibrated daily DAU; gray bars show discovery hits. Today is still accumulating until 00:00 UTC.')
        : l('黄色为 iOS 请求数，灰色为 Android 请求数；配置商店锚点后将自动切换为估算 DAU 走势。', 'Gold bars show iOS hits and gray bars show Android hits. Configure store anchors above to plot calibrated daily DAU.')}</p>
      <div class="legend"><span><i></i>${hasDauCal ? l('估算 DAU', 'Est. DAU') : 'iOS'}</span><span><i></i>${hasDauCal ? l('有效请求数', 'Discovery hits') : 'Android'}</span></div>
      <div class="trend" aria-hidden="true">${report.days.map(d => {
        const primaryVal = hasDauCal ? (d.estDau ?? 0) : d.iosHits;
        const secondaryVal = hasDauCal ? d.totalHits : d.androidHits;
        const h1 = primaryVal > 0 ? Math.max(4, Math.round(primaryVal * 100 / maxDayPrimary)) : 0;
        const h2 = secondaryVal > 0 ? Math.max(4, Math.round(secondaryVal * 100 / maxDaySecondary)) : 0;
        const tip = hasDauCal
          ? `${date(d.day)} · ${l('估算 DAU', 'Est. DAU')} ${fmtNum(d.estDau)} (iOS ${fmtNum(d.iosEstDau)} / And ${fmtNum(d.androidEstDau)}) · ${l('请求', 'Hits')} ${d.totalHits}`
          : `${date(d.day)} · ${l('请求', 'Hits')} ${d.totalHits} (iOS ${d.iosHits} / Android ${d.androidHits})`;
        return `<div title="${esc(tip)}"><i style="height:${h1}%"></i><i style="height:${h2}%"></i></div>`;
      }).join('')}</div>
      ${report.days.length ? `<div class="trend-axis"><span>${date(report.days[0].day)}</span><span>${date(report.days[report.days.length - 1].day)}</span></div>` : ''}
      <details open><summary>${l('每日明细表（UTC）', 'Daily breakdown table (UTC)')}</summary><div class="table-frame scroll"><table><thead><tr>${hasDauCal
        ? `<th>${l('日期', 'Date')}</th><th>${l('估算 DAU', 'Est. DAU')}</th><th>iOS</th><th>Android</th><th>${l('有效请求', 'Hits')}</th><th>iOS:And</th>`
        : `<th>${l('日期', 'Date')}</th><th>${l('有效请求', 'Hits')}</th><th>iOS</th><th>Android</th><th>iOS:And</th><th>${l('旧版隔离', 'Legacy')}</th>`
      }</tr></thead><tbody>${dayRows}</tbody></table></div></details></section>
    <div class="reg-grid">
      <section class="panel"><div class="section-head"><h2>${hasMauCal ? l('月度走势（近 6 个月 · 含估算 MAU）', 'Monthly trend (6m · est. MAU)') : l('月度请求走势（近 6 个月）', 'Monthly discovery hits (6m)')}</h2><span class="hint">${hasMauCal ? l(`近 30 天估算 ${fmtNum(mauCal.scopedTotal)}`, `Rolling 30d ${fmtNum(mauCal.scopedTotal)}`) : l(`近 30 天请求 ${report.rolling30dHits.toLocaleString(loc)}`, `Rolling 30d ${report.rolling30dHits.toLocaleString(loc)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.monthlySeries.map(m => {
          const v = hasMauCal ? (m.estActive ?? 0) : m.hits;
          const tip = hasMauCal
            ? `${m.period} · ${l('估算 MAU', 'Est. MAU')} ${fmtNum(m.estActive)} · ${l('请求', 'Hits')} ${m.hits}`
            : `${m.period} · ${l('请求', 'Hits')} ${m.hits}`;
          return `<div title="${esc(tip)}"><i style="height:${v > 0 ? Math.max(6, Math.round(v * 100 / maxMonthVal)) : 0}%"></i><span>${loc === 'en' ? esc(m.period.slice(5)) : `${Number(m.period.slice(5))}月`}</span></div>`;
        }).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('月份', 'Month')}</th><th>${l('有效请求', 'Hits')}</th>${hasMauCal ? `<th>${l('估算 MAU', 'Est. MAU')}</th>` : ''}<th>iOS:And</th></tr></thead><tbody>${monthRows}</tbody></table></div></section>
      <section class="panel"><div class="section-head"><h2>${hasWauCal ? l('周度走势（近 8 周 · 含估算 WAU）', 'Weekly trend (8w · est. WAU)') : l('周度请求走势（近 8 周）', 'Weekly discovery hits (8w)')}</h2><span class="hint">${hasWauCal ? l(`近 7 天估算 ${fmtNum(wauCal.scopedTotal)}`, `Rolling 7d ${fmtNum(wauCal.scopedTotal)}`) : l(`近 7 天请求 ${report.rolling7dHits.toLocaleString(loc)}`, `Rolling 7d ${report.rolling7dHits.toLocaleString(loc)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.weeklySeries.map(w => {
          const v = hasWauCal ? (w.estActive ?? 0) : w.hits;
          const tip = hasWauCal
            ? `${w.period} · ${l('估算 WAU', 'Est. WAU')} ${fmtNum(w.estActive)} · ${l('请求', 'Hits')} ${w.hits}`
            : `${w.period} · ${l('请求', 'Hits')} ${w.hits}`;
          return `<div title="${esc(tip)}"><i style="height:${v > 0 ? Math.max(6, Math.round(v * 100 / maxWeekVal)) : 0}%"></i><span>${esc(w.period.slice(5))}</span></div>`;
        }).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('自然周', 'ISO week')}</th><th>${l('有效请求', 'Hits')}</th>${hasWauCal ? `<th>${l('估算 WAU', 'Est. WAU')}</th>` : ''}<th>iOS:And</th></tr></thead><tbody>${weekRows}</tbody></table></div></section>
    </div>
    <div class="reg-grid">
      <section class="panel"><h2>${l('平台分布与估算规模', 'Platform share & estimates')}</h2>
        ${report.osBreakdown.length
          ? report.osBreakdown.map(x => bar(osLabel(x.key), x.hits, x.sharePct, x.estDau !== null ? l(`估算 DAU ${x.estDau.toLocaleString(loc)}`, `Est. DAU ${x.estDau.toLocaleString(loc)}`) : undefined)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('平台', 'Platform')}</th><th>${l('请求数', 'Hits')}</th><th>${l('占比', 'Share')}</th><th>${l('估算 DAU', 'Est. DAU')}</th><th>${l('估算 WAU', 'Est. WAU')}</th><th>${l('估算 MAU', 'Est. MAU')}</th></tr></thead><tbody>${osRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无平台请求记录', 'No platform requests yet')}</p>`}</section>
      <section class="panel"><h2>${l('分发渠道占比与估算规模', 'Distribution channels & estimates')}</h2>
        ${report.channelBreakdown.length
          ? report.channelBreakdown.map(x => bar(chLabel(x.key), x.hits, x.sharePct, x.estDau !== null ? l(`估算 DAU ${x.estDau.toLocaleString(loc)}`, `Est. DAU ${x.estDau.toLocaleString(loc)}`) : undefined)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('渠道', 'Channel')}</th><th>${l('请求数', 'Hits')}</th><th>${l('占比', 'Share')}</th><th>${l('估算 DAU', 'Est. DAU')}</th><th>${l('估算 WAU', 'Est. WAU')}</th><th>${l('估算 MAU', 'Est. MAU')}</th></tr></thead><tbody>${chRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无渠道请求记录', 'No channel requests yet')}</p>`}</section>
    </div>
    <section class="panel"><h2>${l('问卷触达与提交（App 来源）', 'Poll reach & submissions (App source)')}</h2>
      ${pollRows ? `<div class="table-frame scroll"><table><thead><tr><th>${l('问卷', 'Poll')}</th><th>${l('投放渠道', 'Channels')}</th><th>${l('状态', 'Status')}</th><th>${l('浏览', 'Views')}</th><th>${l('答卷', 'Responses')}</th><th>${l('转化', 'Rate')}</th></tr></thead><tbody>${pollRows}</tbody></table></div>` : `<p class="empty">${l('暂无关联问卷', 'No linked polls yet')}</p>`}</section>`;
}
