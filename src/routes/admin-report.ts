import type { PollRow } from '../types';
import { appFeedStatus, pick, type AppSourceCount, type CrossAnalysis, type DailyPoint, type ResultOption, type ResultsPayload } from '../lib/db';
import { words } from '../lib/html';
import { t, type Locale } from '../lib/i18n';
import { esc, fmtDate, isMetricKey, nowSec } from '../lib/util';
import { localPath } from '../lib/locale';
import { EVENT_RETENTION_DAYS } from '../lib/cron';
import { resultDimensions, resultFilterParams, untagged, usesArchivedPageviews, type ResultDimension, type ResultFilterChoices, type ResultFilters } from '../lib/result-filters';
import { field, hidden, metrics, reportPath, select, tagChoices, tags, url, type Registry } from './admin-views';

function bar(label: string, count: number, percent: number, depth = 0) {
  return `<div class="result-row" style="--indent:${depth}"><div><span>${esc(label)}</span><small>${count} · ${percent}%</small></div><div class="track"><i style="width:${Math.min(percent, 100)}%"></i></div></div>`;
}

export function questionResultsHtml(loc: Locale, report: ResultsPayload) {
  const l = words(loc);
  const options = (os: ResultOption[], depth: number): string => os.map(o => bar(o.label, o.count, o.percent, depth) + options(o.children || [], depth + 1)).join('');
  const typeNames: Record<string, string> = { single: 'typeSingle', multi: 'typeMulti', cascade: 'typeCascade', text: 'typeText' };
  return report.questions.map((q, i) => {
    const texts = q.texts || [];
    const written = texts.map(x => `<li><span>${esc(x.text)}</span><small>${fmtDate(x.ts, loc)}</small></li>`).join('');
    const textDetails = written ? `<details><summary>${l('查看文字答复', 'View written answers')} · ${texts.length}</summary>${q.answerCount > texts.length ? `<p class="hint">${l('显示最近 ' + texts.length + ' 条，完整答复可导出。', 'Showing the most recent ' + texts.length + '. Export for the complete responses.')}</p>` : ''}<ul class="notes">${written}</ul></details>` : `<p class="hint">${l('暂无文字答复', 'No written answers yet')}</p>`;
    return `<section class="panel question"><div class="q-meta"><span>${l('第 ' + (i + 1) + ' 题', 'Question ' + (i + 1))} · ${esc(t(loc, typeNames[q.type]))} · ${q.required ? l('必答', 'Required') : l('选答', 'Optional')}</span><span>${q.answerCount} ${l('人作答', q.answerCount === 1 ? 'respondent' : 'respondents')}</span></div>
      <h3>${esc(q.title)}</h3>${q.type === 'text' ? textDetails : options(q.options || [], 0)}</section>`;
  }).join('');
}

type ResultSelection = { filters: ResultFilters; choices: ResultFilterChoices; registry: Registry; trendDays: number };

function resultFiltersHtml(loc: Locale, p: PollRow, { filters, choices, registry, trendDays }: ResultSelection) {
  const l = words(loc);
  const labels: Record<ResultDimension, string> = {
    app: l('应用', 'App'), channel: l('渠道', 'Channel'), os: l('系统', 'Operating system'),
    device: l('设备', 'Device'), browser: l('浏览器', 'Browser'),
    language: l('答卷语言', 'Response language'), country: l('地区', 'Region'),
  };
  const advanced = resultDimensions.filter(key => key !== 'channel');
  const appNames = new Map(tagChoices(registry.apps));
  const channelNames = new Map(tagChoices(registry.channels));
  const valueLabel = (key: ResultDimension, value: string) => {
    if (value === untagged) return l('未标记', 'Not recorded');
    const registered = key === 'app' ? appNames.get(value) : key === 'channel' ? channelNames.get(value) : undefined;
    return registered ?? dimensionValue(value, key === 'language' ? 'lang' : key, loc);
  };
  const control = (key: ResultDimension) => {
    const registered = key === 'app' ? appNames.keys() : key === 'channel' ? channelNames.keys() : [];
    const current = filters.dimensions[key] ?? '';
    const values = new Set([...choices[key], ...registered, current]);
    values.delete('');
    values.delete(untagged);
    const options = [...values].map((value): [string, string] => [value, valueLabel(key, value)]);
    options.sort((a, b) => a[1].localeCompare(b[1], loc));
    return field(labels[key], select(key, [
      ['', key === 'channel' ? l('全部渠道', 'All channels') : l('全部', 'All')],
      ...options, [untagged, valueLabel(key, untagged)],
    ], current));
  };
  const path = '/admin/p/' + encodeURIComponent(p.id);
  const clearPath = reportPath(p.id, 'results') + '&days=' + trendDays;
  const common = hidden('tab', 'results') + hidden('lang', loc) + hidden('days', String(trendDays));
  const channel = filters.dimensions.channel ?? '';
  const advancedParams = resultFilterParams(filters);
  advancedParams.delete('channel');
  const active = advanced.flatMap(key => {
    const value = filters.dimensions[key];
    return value ? [[labels[key], valueLabel(key, value)]] : [];
  });
  if (filters.from || filters.to) {
    const dateLabel = filters.from && filters.to ? l('日期（UTC）', 'Dates (UTC)') :
      filters.from ? l('开始日期（UTC）', 'Start date (UTC)') : l('结束日期（UTC）', 'End date (UTC)');
    active.unshift([dateLabel, [filters.from, filters.to].filter(Boolean).join(' – ')]);
  }
  const more = l('更多筛选', 'More filters');
  const appliedCount = active.length ? ' · ' + active.length : '';
  const apply = l('应用筛选', 'Apply filters');
  return `<section class="panel result-filter-bar" id="result-filters" aria-label="${l('筛选答卷', 'Filter responses')}">
    <div class="result-filter-toolbar">
      <form method="get" action="${esc(path)}" class="ws-filter-form result-channel-filter" data-auto-select>
        ${common}${[...advancedParams].map(([key, value]) => hidden(key, value)).join('')}
        ${control('channel')}<button type="submit" class="btn ws-apply">${apply}</button>
      </form>
      <button class="btn" type="button" data-open-result-filters aria-haspopup="dialog" aria-controls="result-filter-dialog" hidden>${more}${appliedCount}</button>
      ${channel || active.length ? `<a class="text-btn" href="${url(clearPath, loc)}">${l('清除筛选', 'Clear filters')}</a>` : ''}
    </div>
    ${active.length ? `<ul class="result-filter-summary" aria-label="${l('已应用的更多筛选', 'Applied additional filters')}">
      ${active.map(([key, value]) => `<li><span>${esc(key)}</span> ${esc(value)}</li>`).join('')}</ul>` : ''}
    <details data-result-filter-fallback class="result-filter-fallback"><summary>${more}${appliedCount}</summary>
      <form method="get" action="${esc(path)}" data-result-filter-form>
        ${common}${hidden('channel', channel)}
        <div class="result-filter-grid">
          ${field(l('开始日期（UTC）', 'Start date (UTC)'), `<input type="date" name="from" value="${esc(filters.from)}">`)}
          ${field(l('结束日期（UTC）', 'End date (UTC)'), `<input type="date" name="to" value="${esc(filters.to)}">`)}
          ${advanced.map(control).join('')}
        </div>
        <div class="actions result-filter-actions">
          <button type="button" class="btn" data-close-result-filters hidden>${l('取消', 'Cancel')}</button>
          <button type="submit" class="btn primary">${apply}</button>
        </div>
      </form>
    </details>
    <dialog class="result-filter-dialog" id="result-filter-dialog" aria-labelledby="result-filter-title"><h2 id="result-filter-title">${more}</h2></dialog>
  </section>`;
}

export function resultsHtml(loc: Locale, p: PollRow, report: ResultsPayload, days: DailyPoint[], views: number, selection: ResultSelection) {
  const l = words(loc), base = reportPath(p.id, 'results'), max = Math.max(1, ...days.flatMap(d => [d.responses, d.pageviews]));
  const responses = l('答卷', 'Responses'), visits = l('浏览', 'Views');
  const { filters, trendDays } = selection;
  const params = resultFilterParams(filters);
  const filtered = params.size > 0;
  const trendPath = (n: number) => base + '&days=' + n + (filtered ? '&' + params : '');
  const exportPath = '/admin/polls/' + encodeURIComponent(p.id) + '/export';
  const csv = new URLSearchParams(params);
  csv.set('format', 'csv');
  const browsingNote = usesArchivedPageviews(filters)
    ? l('答卷来自成功提交，浏览量按站点的采样设置记录。', 'Responses count successful submissions. Views count visits recorded at the site’s sampling rate.')
    : l('按应用、渠道或答卷语言筛选时，浏览量来自最近 ' + EVENT_RETENTION_DAYS + ' 天的采样明细。', 'When filtering by app, channel or response language, views come from the last ' + EVENT_RETENTION_DAYS + ' days of sampled events.');
  const date = (d: string) => fmtDate(Date.parse(d + 'T00:00:00Z') / 1000, loc, true);
  const rows = days.map(d => `<tr><th scope="row">${date(d.day)}</th><td>${d.responses}</td><td>${d.pageviews}</td></tr>`).join('');
  return `${resultFiltersHtml(loc, p, selection)}
    ${metrics([[filtered ? l('筛选答卷', 'Filtered responses') : l('累计答卷', 'Total responses'), report.total],
      [filtered ? l('筛选浏览', 'Filtered views') : l('累计浏览', 'Total views'), views], [l('题目', 'Questions'), report.questions.length]], loc)}
    <section class="panel"><div class="section-head"><h2>${l('近期走势', 'Recent activity')}</h2>
    <nav class="segments ws-segments" aria-label="${l('走势时间范围', 'Activity period')}">${[7, 14].map(n => `<a href="${url(trendPath(n), loc)}"${trendDays === n ? ' aria-current="true"' : ''}>${n} ${l('天', 'days')}</a>`).join('')}</nav></div>
    <p class="hint">${browsingNote}</p>
    <div class="legend"><span><i></i>${responses}</span><span><i></i>${visits}</span></div>
    <div class="trend" aria-hidden="true">${days.map(d => `<div title="${date(d.day)} · ${responses} ${d.responses} / ${visits} ${d.pageviews}"><i style="height:${d.responses / max * 100}%"></i><i style="height:${d.pageviews / max * 100}%"></i></div>`).join('')}</div>
    ${days.length ? `<div class="trend-axis"><span>${date(days[0].day)}</span><span>${date(days[days.length - 1].day)}</span></div>` : ''}
    <details><summary>${l('查看每日数值（UTC）', 'View daily values (UTC)')}</summary><table><thead><tr><th>${l('日期', 'Date')}</th><th>${responses}</th><th>${visits}</th></tr></thead><tbody>${rows}</tbody></table></details></section>
    <div class="section-head"><h2>${l('逐题结果', 'Question results')}</h2><span class="hint">${filtered ? l('当前筛选', 'Current filters') : l('全部时间', 'All time')}</span></div><p class="hint ws-denominator">${l('比例以该题实际作答人数为分母。多选题的比例合计可超过 100%。', 'Percentages use the number of people who answered each question. Multiple-choice totals can exceed 100%.')}</p>
    ${filtered && !report.total ? `<p class="empty">${l('暂无符合筛选条件的答卷', 'No responses match these filters')}</p>` : questionResultsHtml(loc, report)}
    <section class="panel"><h2>${l('导出答卷', 'Export responses')}</h2><p class="hint">${filtered ? l('导出当前筛选的答卷。', 'Exports use the current filters.') + ' ' : ''}${l('JSON 包含题目结构和答卷。CSV 每行是一项答案，附题目 ID、选项 ID 和选项路径。', 'JSON includes the poll structure and responses. Each CSV row holds one answer with question ID, option ID and option path.')}</p>
    <div class="actions"><a class="btn" href="${url(exportPath + (filtered ? '?' + params : ''), loc)}">JSON ↓</a>
    <a class="btn" href="${url(exportPath + '?' + csv, loc)}">CSV ↓</a></div></section>`;
}

function dimensionValue(raw: string, dimension: string, loc: Locale) {
  const l = words(loc);
  if (!raw || raw === 'unknown') return l('未知', 'Unknown');
  if (dimension === 'device') {
    const labels: Record<string, string> = { mobile: l('手机', 'Phone'), desktop: l('电脑', 'Desktop'), tablet: l('平板', 'Tablet') };
    return Object.hasOwn(labels, raw) ? labels[raw] : raw;
  }
  if (dimension === 'lang' || dimension === 'country') {
    try {
      return new Intl.DisplayNames(loc, { type: dimension === 'lang' ? 'language' : 'region' }).of(raw) || raw;
    } catch { return raw; }
  }
  return raw;
}

function appSourcesHtml(loc: Locale, poll: PollRow, sources: AppSourceCount[], reg: Registry) {
  const l = words(loc), settings = url(reportPath(poll.id, 'settings') + '#app-targeting', loc);
  const appNames = new Map(reg.apps.map((entry) => [entry.slug, entry.name]));
  const channelNames = new Map(reg.channels.map((entry) => [entry.slug, entry.name]));
  const keys = tags(poll.extra_keys);
  const configured = keys.includes('app') && keys.includes('channel');
  const rows = sources.map(({ app, channel, pageviews, responses }) => {
    const identified = app || channel;
    const cells = identified
      ? `<th scope="row">${esc(appNames.get(app) ?? (app || '—'))}</th><td>${esc(channelNames.get(channel) ?? (channel || '—'))}</td>`
      : `<th scope="row" colspan="2">${l('来源未知', 'Unknown source')}</th>`;
    const filters = new URLSearchParams({ app: app || untagged, channel: channel || untagged });
    const results = reportPath(poll.id, 'results') + '&' + filters;
    return `<tr>${cells}<td>${identified ? pageviews : '—'}</td><td>${responses}</td><td>
      <a href="${url(results, loc)}">${l('查看结果', 'View results')}</a></td></tr>`;
  }).join('');
  return `<section class="panel" id="app-sources"><div class="section-head"><h2>${l('App 渠道答卷', 'Responses by app channel')}</h2>
    ${configured ? '' : `<a class="text-btn" href="${settings}">${l('设置来源统计', 'Set up source tracking')} →</a>`}</div>
    <p class="hint">${l('按参与链接统计。浏览量为启用后仍在保留期内的采样记录，答卷计全部成功提交。历史或无法识别的答卷计入「来源未知」。', 'Counts use the participation link. Views are sampled events recorded since tracking was enabled and still in retention. Responses include all successful submissions. Older or unattributed responses count as Unknown source.')}</p>
    ${rows ? `<div class="table-frame scroll" tabindex="0" role="region" aria-label="${l('App 渠道答卷表', 'Responses by app channel table')}"><table><thead><tr><th scope="col">${l('应用', 'App')}</th><th scope="col">${l('渠道', 'Channel')}</th>
    <th scope="col">${l('采样浏览', 'Sampled views')}</th><th scope="col">${l('答卷', 'Responses')}</th>
    <th scope="col">${l('逐题结果', 'Question results')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<p class="empty">${l('暂无渠道浏览或成功答卷', 'No identified views or successful responses yet')}</p>`}</section>`;
}

export function audienceHtml(
  loc: Locale, p: PollRow, bd: ResultsPayload['breakdown'], cross: CrossAnalysis, params: URLSearchParams,
  sources: AppSourceCount[], reg: Registry
) {
  const l = words(loc);
  const dims: [string, string][] = [['device', l('设备', 'Device')], ['lang', l('界面语言', 'UI language')], ['browser', l('浏览器', 'Browser')], ['os', l('系统', 'Operating system')], ['country', l('国家／地区', 'Region')]];
  const dimension = dims.find(([key]) => key === params.get('dimension'))?.[0] || 'device';
  const crossDim = params.get('compare') === 'lang' ? 'lang' : 'device';
  const qs = crossDim === 'lang' ? cross.crossLang : cross.cross;
  const q = qs.find(x => x.id === params.get('question')) || qs[0];
  const columns = q ? [...new Set(q.rows.flatMap(r => Object.keys(r.counts)))] : [];
  const keys = tags(p.extra_keys).filter(isMetricKey);
  const source = keys.find(k => k === params.get('source')) || keys[0] || '';
  const form = (control: string, keep: Record<string, string>, label: string, anchor: string) => `<form method="get" action="/admin/p/${esc(p.id)}#${anchor}" class="ws-filter-form" data-auto-select>
    ${hidden('lang', loc)}${hidden('tab', 'audience')}${Object.entries(keep).filter(([, v]) => v).map(([k, v]) => hidden(k, v)).join('')}${control}
    <button class="btn small ws-apply">${label}</button></form>`;
  const distributions = (values: Record<string, number>, key: string, empty: string, denominator?: number) => {
    const entries = Object.entries(values).sort((a, b) => b[1] - a[1]);
    const total = denominator ?? entries.reduce((n, [, v]) => n + v, 0);
    return entries.map(([k, v]) => bar(dimensionValue(k, key, loc), v, total ? Math.round(v * 100 / total) : 0)).join('') || `<p class="empty">${empty}</p>`;
  };
  const update = l('更新', 'Update'), question = q?.id || '';
  // Device is a bounded, complete dimension, even for polls with many languages or regions.
  const total = Object.values(bd.device || {}).reduce((n, v) => n + v, 0);
  return `<section class="panel" id="breakdown"><div class="section-head"><h2>${l('答卷构成', 'Response breakdown')}</h2>
    ${form(field(l('统计维度', 'Dimension'), select('dimension', dims, dimension)), { compare: crossDim, question, source }, update, 'breakdown')}</div>
    ${distributions(bd[dimension] || {}, dimension, l('收到答卷后显示构成', 'Breakdown appears after the first response'), total)}</section>
    <section class="panel" id="comparison"><h2>${l('选项交叉分析', 'Option breakdown')}</h2>
    ${q && columns.length ? form(`<div class="two-fields">${field(l('选择题目', 'Question'), select('question', qs.map(x => [x.id, x.title]), q.id))}
      ${field(l('对比维度', 'Compare by'), select('compare', [dims[0], dims[1]], crossDim))}</div>`, { dimension, source }, update, 'comparison') +
       `<div class="table-frame scroll" tabindex="0" role="region" aria-label="${l('选项交叉分析表', 'Option breakdown table')}"><table><thead><tr><th>${l('选项', 'Option')}</th>${columns.map(k => `<th>${esc(dimensionValue(k, crossDim, loc))}</th>`).join('')}<th>${l('合计', 'Total')}</th></tr></thead>
       <tbody>${q.rows.map(r => `<tr><th scope="row">${esc(r.label)}</th>${columns.map(k => `<td>${r.counts[k] || 0}</td>`).join('')}<td>${r.total}</td></tr>`).join('')}</tbody></table></div>` : `<p class="empty">${l('还没有可比较的选项答卷', 'No choice answers to compare yet')}</p>`}</section>
    ${appSourcesHtml(loc, p, sources, reg)}
    <section class="panel" id="sources"><div class="section-head"><h2>${l('来源浏览', 'Views by source')}</h2>${source ? form(field(l('来源维度', 'Source dimension'), select('source', keys.map(k => [k, k]), source)), { dimension, compare: crossDim, question }, update, 'sources') : ''}</div>
    ${source ? `<p class="hint">${l('比例以保留的明细中携带该维度的采样浏览量为分母。', 'Shares use recorded pageviews with this dimension in the retained event history.')}</p>` + distributions(cross.extraDist[source] || {}, '', l('该维度暂无浏览记录', 'No pageviews for this dimension yet')) :
      `<p class="hint">${l('在问卷设置中添加允许统计的来源维度。', 'Add an allowed source dimension in poll settings.')}</p><a class="text-btn" href="${url(reportPath(p.id, 'settings'), loc)}">${l('打开设置', 'Open settings')} →</a>`}</section>`;
}

function discoveryHtml(loc: Locale, poll: PollRow, reg: Registry, app: string, selectedChannel: string) {
  const l = words(loc), timestamp = nowSec();
  const apps = new Map(tagChoices(reg.apps));
  for (const slug of [...tags(poll.apps), app]) if (slug && !apps.has(slug)) apps.set(slug, slug);
  const channels = new Map(tagChoices(reg.channels));
  for (const slug of [...tags(poll.channels), selectedChannel]) if (slug && !channels.has(slug)) channels.set(slug, slug);
  channels.set('', l('未指定渠道', 'No channel specified'));
  const reasons = {
    draft: l('问卷尚未发布', 'The poll is still a draft'),
    closed: l('问卷已手动截止', 'The poll was closed manually'),
    expired: l('已到截止时间', 'The deadline has passed'),
    app: l('未选择此应用', 'This app is outside the targeting'),
    channel: l('未选择此渠道', 'This channel is outside the targeting'),
    unlisted: l('问卷未收录，且未定向应用或渠道', 'Unlisted and no app or channel targeting'),
    eligible: l('符合投放条件', 'Eligible for this feed'),
  };
  const settings = reportPath(poll.id, 'settings');
  const rows = [...channels].map(([channel, label]) => {
    const status = appFeedStatus(poll, app, channel, timestamp);
    const visible = status === 'eligible';
    const target = status === 'app' || status === 'channel';
    const params = new URLSearchParams({ lang: loc });
    if (app) params.set('app', app);
    if (channel) params.set('channel', channel);
    const action = visible
      ? `<a class="text-btn" href="/api/app/polls?${esc(params.toString())}" target="_blank" rel="noopener">${l('查看接口', 'View feed')} ↗</a>`
      : `<a class="text-btn" href="${url(settings + (target ? '#app-targeting' : status === 'unlisted' ? '#poll-publishing' : '#poll-lifecycle'), loc)}">${target ? l('修改定向', 'Edit targeting') : l('打开设置', 'Open settings')} →</a>`;
    return `<tr data-channel="${esc(channel)}" data-match="${visible}"${channel && channel === selectedChannel ? ' class="selected-channel"' : ''}>
      <th scope="row">${esc(label)}</th><td><span class="status${visible ? ' open' : ''}">${reasons[status]}</span></td><td>${action}</td></tr>`;
  }).join('');
  const options: [string, string][] = [['', l('未指定应用', 'No app specified')], ...apps];
  return `<section class="panel" id="discovery"><div class="section-head"><h2>${l('App 渠道投放', 'App channel eligibility')}</h2>
    <form method="get" action="/admin/p/${esc(poll.id)}#discovery" class="ws-filter-form" data-auto-select>${hidden('lang', loc)}${hidden('tab', 'distribution')}
    ${field(l('应用', 'App'), select('app', options, app))}<button class="btn small ws-apply">${l('检查渠道', 'Check channels')}</button></form></div>
    <div class="table-frame scroll" tabindex="0" role="region" aria-label="${l('各渠道投放条件', 'Eligibility by channel')}"><table><thead><tr><th scope="col">${l('渠道', 'Channel')}</th>
    <th scope="col">${l('状态与原因', 'Status and reason')}</th><th scope="col">${l('操作', 'Action')}</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

export function distributionHtml(loc: Locale, p: PollRow, reg: Registry, origin: string, app: string, channel: string) {
  const l = words(loc), title = pick(loc, p.title, p.title_en), path = (s: string) => localPath(s, loc);
  const publicUrl = origin + path('/p/' + p.id), embedUrl = origin + path('/embed/' + p.id);
  const previewPath = '/embed/' + p.id + '?preview=1';
  const snippets: [string, string, string][] = [
    ['script', 'Script', `<div class="voxpop-poll" data-poll="${p.id}" data-lang="${loc}"></div>\n<script src="${esc(origin)}/embed.js" defer></script>`],
    ['npm', 'npm', `<div id="poll"></div>\n<script type="module">\n  import VoxPop from 'voxpop-embed';\n  VoxPop.mount(document.getElementById('poll'), {\n    host: ${JSON.stringify(origin)}, poll: ${JSON.stringify(p.id)}, lang: ${JSON.stringify(loc)}\n  });\n</script>`],
    ['iframe', 'iframe', `<iframe src="${esc(embedUrl)}" title="${esc(title)}" loading="lazy"\n  style="width:100%;height:640px;border:0"></iframe>`],
  ];
  const copy = l('复制代码', 'Copy code');
  return `<div class="dist-grid"><section class="panel"><h2>${l('链接与二维码', 'Link and QR code')}</h2>
    ${field(l('公开地址', 'Public URL'), `<input id="public-link" readonly value="${esc(publicUrl)}">`)}<div class="actions">
    <button class="btn" type="button" data-copy="public-link">${l('复制链接', 'Copy link')}</button><a class="btn" href="${url('/p/' + p.id + '/share', loc)}">${l('二维码海报', 'QR poster')}</a></div></section>
    <section class="panel"><h2>${l('网页嵌入', 'Embed on a website')}</h2><div class="segments ws-code-controls" data-snippet-buttons role="group" aria-label="${l('嵌入方式', 'Embed format')}">
    ${snippets.map(([k, label], i) => `<button type="button" data-snippet="${k}" aria-controls="code-${k}" aria-pressed="${i === 0}">${label}</button>`).join('')}</div>
    ${snippets.map(([k, label, snippet]) => `<div id="code-${k}" data-snippet-panel="${k}">${field(l('嵌入代码', 'Embed code') + ' · ' + label, `<textarea id="snippet-${k}" class="codebox" rows="5" readonly>${esc(snippet)}</textarea>`)}
      ${k === 'npm' ? '<code>npm install voxpop-embed</code>' : ''}<div class="actions"><button type="button" class="btn" data-copy="snippet-${k}">${copy}</button></div></div>`).join('')}</section></div>
    <section class="panel"><div class="section-head"><h2>${l('嵌入试填', 'Test the embed')}</h2>
    <div class="segments" role="group" aria-label="${l('预览宽度', 'Preview width')}"><button type="button" data-frame-width="wide" aria-controls="embed-preview" aria-pressed="true">${l('宽屏', 'Wide')}</button>
    <button type="button" data-frame-width="phone" aria-controls="embed-preview" aria-pressed="false">${l('手机', 'Phone')}</button></div></div>
    <p class="hint">${l('试填仅限预览，不会提交答卷或计入浏览。', 'Preview responses stay in the frame and are excluded from analytics.')}</p>
    <iframe class="frame-preview" id="embed-preview" src="${url(previewPath, loc)}" title="${esc(l('问卷试填', 'Test poll') + ' · ' + title)}" height="430" loading="lazy"></iframe></section>
    ${discoveryHtml(loc, p, reg, app, channel)}<output class="feedback" aria-live="polite"></output>`;
}
