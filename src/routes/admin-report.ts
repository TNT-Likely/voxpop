import type { PollRow } from '../types';
import { pick, type CrossAnalysis, type DailyPoint, type ResultOption, type ResultsPayload } from '../lib/db';
import { words } from '../lib/html';
import { t, type Locale } from '../lib/i18n';
import { esc, fmtDate, isMetricKey } from '../lib/util';
import { localPath } from '../lib/locale';
import { field, hidden, metrics, reportPath, select, tagChoices, tags, url, type Registry } from './admin-views';

function bar(label: string, count: number, percent: number, depth = 0) {
  return `<div class="result-row" style="--indent:${depth}"><div><span>${esc(label)}</span><small>${count} · ${percent}%</small></div><div class="track"><i style="width:${Math.min(percent, 100)}%"></i></div></div>`;
}

export function resultsHtml(loc: Locale, p: PollRow, report: ResultsPayload, days: DailyPoint[], views: number) {
  const l = words(loc), base = reportPath(p.id, 'results'), max = Math.max(1, ...days.flatMap(d => [d.responses, d.pageviews]));
  const responses = l('答卷', 'Responses'), visits = l('浏览', 'Views');
  const date = (d: string) => fmtDate(Date.parse(d + 'T00:00:00Z') / 1000, loc, true);
  const rows = days.map(d => `<tr><th scope="row">${date(d.day)}</th><td>${d.responses}</td><td>${d.pageviews}</td></tr>`).join('');
  const options = (os: ResultOption[], depth: number): string => os.map(o => bar(o.label, o.count, o.percent, depth) + options(o.children || [], depth + 1)).join('');
  const typeNames: Record<string, string> = { single: 'typeSingle', multi: 'typeMulti', cascade: 'typeCascade', text: 'typeText' };
  const questions = report.questions.map((q, i) => {
    const texts = q.texts || [];
    const written = texts.map(x => `<li><span>${esc(x.text)}</span><small>${fmtDate(x.ts, loc)}</small></li>`).join('');
    const textDetails = written ? `<details><summary>${l('查看文字答复', 'View written answers')} · ${texts.length}</summary>${q.answerCount > texts.length ? `<p class="hint">${l('显示最近 ' + texts.length + ' 条，完整答复可从下方导出。', 'Showing the most recent ' + texts.length + '. Export for the complete responses.')}</p>` : ''}<ul class="notes">${written}</ul></details>` : `<p class="hint">${l('暂无文字答复', 'No written answers yet')}</p>`;
    return `<section class="panel question"><div class="q-meta"><span>${l('第 ' + (i + 1) + ' 题', 'Question ' + (i + 1))} · ${esc(t(loc, typeNames[q.type]))} · ${q.required ? l('必答', 'Required') : l('选答', 'Optional')}</span><span>${q.answerCount} ${l('人作答', q.answerCount === 1 ? 'respondent' : 'respondents')}</span></div>
      <h3>${esc(q.title)}</h3>${q.type === 'text' ? textDetails : options(q.options || [], 0)}</section>`;
  }).join('');
  return `${metrics([[l('累计答卷', 'Total responses'), report.total], [l('累计浏览', 'Total views'), views], [l('题目', 'Questions'), report.questions.length]], loc)}
    <section class="panel"><div class="section-head"><h2>${l('近期走势', 'Recent activity')}</h2>
    <nav class="segments ws-segments" aria-label="${l('走势时间范围', 'Activity period')}">${[7, 14].map(n => `<a href="${url(base + '&days=' + n, loc)}"${days.length === n ? ' aria-current="true"' : ''}>${n} ${l('天', 'days')}</a>`).join('')}</nav></div>
    <p class="hint">${l('答卷来自成功提交，浏览量按站点的采样设置记录。', 'Responses count successful submissions. Views count visits recorded at the site’s sampling rate.')}</p>
    <div class="legend"><span><i></i>${responses}</span><span><i></i>${visits}</span></div>
    <div class="trend" aria-hidden="true">${days.map(d => `<div title="${date(d.day)} · ${responses} ${d.responses} / ${visits} ${d.pageviews}"><i style="height:${d.responses / max * 100}%"></i><i style="height:${d.pageviews / max * 100}%"></i></div>`).join('')}</div>
    ${days.length ? `<div class="trend-axis"><span>${date(days[0].day)}</span><span>${date(days[days.length - 1].day)}</span></div>` : ''}
    <details><summary>${l('查看每日数值（UTC）', 'View daily values (UTC)')}</summary><table><thead><tr><th>${l('日期', 'Date')}</th><th>${responses}</th><th>${visits}</th></tr></thead><tbody>${rows}</tbody></table></details></section>
    <div class="section-head"><h2>${l('逐题结果', 'Question results')}</h2><span class="hint">${l('全部时间', 'All time')}</span></div><p class="hint ws-denominator">${l('比例以该题实际作答人数为分母。多选题的比例合计可超过 100%。', 'Percentages use the number of people who answered each question. Multiple-choice totals can exceed 100%.')}</p>
    ${questions}<section class="panel"><h2>${l('导出答卷', 'Export responses')}</h2><p class="hint">${l('JSON 按答卷保存，CSV 每行是一项答案。', 'JSON groups answers by response. CSV has one row per answer item.')}</p>
    <div class="actions"><a class="btn" href="${url('/admin/polls/' + p.id + '/export', loc)}">JSON ↓</a><a class="btn" href="${url('/admin/polls/' + p.id + '/export?format=csv', loc)}">CSV ↓</a></div></section>`;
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

export function audienceHtml(loc: Locale, p: PollRow, bd: ResultsPayload['breakdown'], cross: CrossAnalysis, params: URLSearchParams) {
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
    <section class="panel" id="sources"><div class="section-head"><h2>${l('来源浏览', 'Views by source')}</h2>${source ? form(field(l('来源维度', 'Source dimension'), select('source', keys.map(k => [k, k]), source)), { dimension, compare: crossDim, question }, update, 'sources') : ''}</div>
    ${source ? `<p class="hint">${l('比例以保留的明细中携带该维度的采样浏览量为分母。', 'Shares use recorded pageviews with this dimension in the retained event history.')}</p>` + distributions(cross.extraDist[source] || {}, '', l('该维度暂无浏览记录', 'No pageviews for this dimension yet')) :
      `<p class="hint">${l('在问卷设置中添加允许统计的来源维度。', 'Add an allowed source dimension in poll settings.')}</p><a class="text-btn" href="${url(reportPath(p.id, 'settings'), loc)}">${l('打开设置', 'Open settings')} →</a>`}</section>`;
}

export function distributionHtml(loc: Locale, p: PollRow, reg: Registry, origin: string, app: string, channel: string, match: boolean) {
  const l = words(loc), title = pick(loc, p.title, p.title_en), path = (s: string) => localPath(s, loc);
  const publicUrl = origin + path('/p/' + p.id), embedUrl = origin + path('/embed/' + p.id);
  const previewPath = '/embed/' + p.id + '?preview=1';
  const snippets: [string, string, string][] = [
    ['script', 'Script', `<div class="voxpop-poll" data-poll="${p.id}" data-lang="${loc}"></div>\n<script src="${esc(origin)}/embed.js" defer></script>`],
    ['npm', 'npm', `<div id="poll"></div>\n<script type="module">\n  import VoxPop from 'voxpop-embed';\n  VoxPop.mount(document.getElementById('poll'), {\n    host: ${JSON.stringify(origin)}, poll: ${JSON.stringify(p.id)}, lang: ${JSON.stringify(loc)}\n  });\n</script>`],
    ['iframe', 'iframe', `<iframe src="${esc(embedUrl)}" title="${esc(title)}" loading="lazy"\n  style="width:100%;height:640px;border:0"></iframe>`],
  ];
  const generic: [string, string] = ['', l('未指定', 'Unspecified')];
  const copy = l('复制代码', 'Copy code'), params = new URLSearchParams({ lang: loc });
  if (app) params.set('app', app);
  if (channel) params.set('channel', channel);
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
    <section class="panel" id="discovery"><h2>${l('App 发现预览', 'App discovery preview')}</h2><p class="hint">${l('选择应用与渠道，查看这份问卷能否出现在该入口。', 'Choose an app and channel to check whether this poll appears in that feed.')}</p>
    <form method="get" action="/admin/p/${esc(p.id)}#discovery" data-auto-select>${hidden('lang', loc)}${hidden('tab', 'distribution')}<div class="two-fields">
    ${field(l('应用', 'App'), select('app', [generic, ...tagChoices(reg.apps)], app))}${field(l('渠道', 'Channel'), select('channel', [generic, ...tagChoices(reg.channels)], channel))}</div>
    <button class="btn small ws-apply">${l('检查匹配', 'Check match')}</button></form>
    <p class="notice ws-match" role="status" data-match="${match}">${match ? l('匹配，会出现在该入口。', 'Match. This poll appears in this feed.') : l('未匹配，该入口不会展示这份问卷。', 'No match. This poll is hidden in this feed.')}</p>
    <div class="actions"><a class="text-btn" href="${url(reportPath(p.id, 'settings'), loc)}">${l('修改定向', 'Edit targeting')} →</a><a class="text-btn" href="/api/app/polls?${esc(params.toString())}" target="_blank" rel="noopener">${l('查看接口', 'View feed API')} ↗</a></div></section><output class="feedback" aria-live="polite"></output>`;
}
