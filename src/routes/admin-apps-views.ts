import type { PollRow } from '../types';
import type {
  AppBucketFilter, AppMetricsMode, AppRatioReport, ClientActivityReport,
} from '../lib/db';
import { words } from '../lib/html';
import type { Locale } from '../lib/i18n';
import { esc, fmtDate } from '../lib/util';
import {
  back, field, hidden, notice, reportPath, select, statusBadge, tagChoices, url,
  type Registry,
} from './admin-views';

export interface AppDashboardFilters {
  mode: AppMetricsMode;
  app: string;
  channel: string;
  os: string;
  days: number;
  bucket: AppBucketFilter;
}

const channelTone = (slug: string, os?: string) => {
  if (slug === 'appstore') return 'ch-appstore';
  if (slug === 'ipa') return 'ch-ipa';
  if (slug === 'apk') return 'ch-apk';
  if (slug === 'googleplay') return 'ch-googleplay';
  if (os === 'iOS') return 'ch-ipa';
  if (os === 'Android') return 'ch-apk';
  return 'ch-other';
};

function makePathBuilder(loc: Locale, filters: AppDashboardFilters) {
  return (basePath: string, override: Partial<AppDashboardFilters> = {}) => {
    const next = { ...filters, ...override };
    const p = new URLSearchParams();
    if (next.mode === 'activity') p.set('mode', 'activity');
    if (next.app) p.set('app', next.app);
    if (next.os) p.set('os', next.os);
    if (next.channel) p.set('channel', next.channel);
    if (next.days !== 7) p.set('days', String(next.days));
    if (next.mode === 'ratio' && next.bucket === 'all') p.set('bucket', 'all');
    const q = p.toString();
    return url(basePath + (q ? '?' + q : ''), loc);
  };
}

function fmtDelta(pct: number | null) {
  if (pct === null) return '';
  const cls = pct > 0 ? 'delta-up' : pct < 0 ? 'delta-down' : 'delta-flat';
  const sign = pct > 0 ? '+' : '';
  return `<em class="kpi-delta ${cls}">${sign}${pct}%</em>`;
}

function pollReachSection(
  loc: Locale,
  pollStats: AppRatioReport['pollStats'],
  chLabel: (k: string) => string,
) {
  const l = words(loc);
  const pollRows = pollStats.map(p => {
    const rate = p.pageviews > 0 ? Math.round(p.responses * 100 / p.pageviews) + '%' : '—';
    const targetCh = p.channels
      ? p.channels.split(',').map(c => chLabel(c.trim())).join(' / ')
      : l('全渠道', 'All channels');
    return `<tr><th scope="row"><a class="row-title" href="${url(reportPath(p.id, 'results'), loc)}">${esc(p.title)}</a></th><td><span class="hint">${esc(targetCh)}</span></td><td>${statusBadge({ status: p.status as PollRow['status'], close_at: p.close_at }, loc)}</td><td>${p.pageviews.toLocaleString(loc)}</td><td>${p.responses.toLocaleString(loc)}</td><td>${rate}</td></tr>`;
  }).join('');
  return `<section class="panel"><h2>${l('问卷触达与提交（App 来源）', 'Poll reach & submissions (App source)')}</h2>
    ${pollRows ? `<div class="table-frame scroll"><table><thead><tr><th>${l('问卷', 'Poll')}</th><th>${l('投放渠道', 'Channels')}</th><th>${l('状态', 'Status')}</th><th>${l('浏览', 'Views')}</th><th>${l('答卷', 'Responses')}</th><th>${l('转化', 'Rate')}</th></tr></thead><tbody>${pollRows}</tbody></table></div>` : `<p class="empty">${l('暂无关联问卷', 'No linked polls yet')}</p>`}</section>`;
}

/** 模式一：零指纹渠道比例与商店锚点反推主视图（比例优先） */
export function appRatioHtml(
  loc: Locale,
  report: AppRatioReport,
  reg: Registry,
  filters: AppDashboardFilters,
  message?: string,
) {
  const l = words(loc);
  const { app: selectedApp, channel: selectedChannel, os: selectedOs, days, bucket } = filters;
  const appNames = new Map(reg.apps.map(x => [x.slug, x.name]));
  const channelNames = new Map(reg.channels.map(x => [x.slug, x.name]));
  const buildPath = makePathBuilder(loc, filters);
  const osLabel = (k: string) => k === 'Other' ? l('其他', 'Other') : k;
  const chLabel = (k: string) => k === 'unknown' ? l('未标渠道', 'No channel') : (channelNames.get(k) ?? k);
  const date = (d: string) => fmtDate(Date.parse(d + 'T00:00:00Z') / 1000, loc, true);
  const fmtNum = (v: number | null) => (v !== null ? v.toLocaleString(loc) : '—');
  const fmtPct = (v: number | null) => (v !== null ? v.toFixed(1) + '%' : '—');
  const fmtMul = (v: number | null) => (v !== null ? v.toFixed(2) + '×' : '—');
  const bar = (label: string, primary: number, percent: number, secondary?: string) =>
    `<div class="result-row"><div><span>${esc(label)}</span><small>${percent.toFixed(1)}% · ${primary.toLocaleString(loc)}${secondary ? ' · ' + esc(secondary) : ''}</small></div><div class="track"><i style="width:${Math.min(percent, 100)}%"></i></div></div>`;

  const ws = report.windowShare;
  const s7 = report.rolling7dShare;
  const s30 = report.rolling30dShare;
  const anchorChName = chLabel(report.anchorChannel);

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

  const scopeParts = [
    selectedApp ? (appNames.get(selectedApp) ?? selectedApp) : l('全部应用', 'All apps'),
    selectedOs ? osLabel(selectedOs) : '',
    selectedChannel ? chLabel(selectedChannel) : '',
    bucket === 'all' ? l('全部请求（含计数客户端）', 'All requests (incl. activity clients)') : l('仅纯净发现请求', 'Clean discovery only'),
    `${days} ${l('天', 'days')}`,
  ].filter(Boolean);

  const legacyPct = (report.totalHits + report.legacyHits) > 0
    ? Math.round((report.legacyHits * 100) / (report.totalHits + report.legacyHits))
    : 0;

  let modeHintHtml = '';
  if (bucket === 'all' && report.legacyHits > 0) {
    modeHintHtml = `<p class="notice ws-notice">${l(
      `当前视图合并了 ${report.legacyHits.toLocaleString(loc)} 次携带客户端计数的旧版/不同节流请求，不同版本升级速度差异可能影响比例；建议优先看「仅纯净请求」或切到「客户端匿名计数」模式查看其原生统计。`,
      `Including ${report.legacyHits.toLocaleString(loc)} client-activity requests (different throttle rate) may skew channel ratios. Prefer Clean only, or switch to Client-counted mode for their native metrics.`
    )}</p>`;
  } else if (report.totalHits === 0 && (report.legacyHits > 0 || report.hasClientActivityData)) {
    modeHintHtml = `<p class="notice ws-notice">${l(
      `当前窗口暂无纯净发现请求，但检测到客户端匿名计数数据${report.legacyHits > 0 ? `（含 ${report.legacyHits.toLocaleString(loc)} 次计数客户端请求）` : ''}。`,
      `No clean discovery hits in this window yet, but client-counted activity data is available.`
    )} <a class="text-btn" href="${buildPath('/admin/apps', { mode: 'activity' })}">${l('切换到客户端匿名计数模式', 'Switch to Client-counted mode')} →</a>${report.legacyHits > 0 ? ` · <a class="text-btn" href="${buildPath('/admin/apps', { bucket: 'all' })}">${l('合并查看全部请求比例', 'View combined ratio')} →</a>` : ''}</p>`;
  }

  // Ratio Hero (Platform stacked bar + Channel stacked bar + 7d/30d stability strip)
  const platformBar = ws.totalHits > 0
    ? `<div class="share-bar" role="img" aria-label="iOS ${fmtPct(ws.iosPct)} / Android ${fmtPct(ws.androidPct)}">
        ${ws.iosHits > 0 ? `<i class="seg-ios" style="flex:${ws.iosHits} 1 0%" title="iOS ${fmtPct(ws.iosPct)} (${ws.iosHits.toLocaleString(loc)})"></i>` : ''}
        ${ws.androidHits > 0 ? `<i class="seg-android" style="flex:${ws.androidHits} 1 0%" title="Android ${fmtPct(ws.androidPct)} (${ws.androidHits.toLocaleString(loc)})"></i>` : ''}
        ${ws.otherHits > 0 ? `<i class="seg-other" style="flex:${ws.otherHits} 1 0%" title="${esc(l('其他', 'Other'))} ${fmtPct(ws.otherPct)} (${ws.otherHits.toLocaleString(loc)})"></i>` : ''}
      </div>`
    : `<div class="share-bar share-bar-empty"></div>`;

  const channelBar = report.channelBreakdown.length > 0 && report.totalHits > 0
    ? `<div class="share-bar" role="img" aria-label="${esc(l('分发渠道占比条', 'Channel share bar'))}">
        ${report.channelBreakdown.filter(c => c.hits > 0).map(c =>
          `<i class="${channelTone(c.key, c.os)}" style="flex:${c.hits} 1 0%" title="${esc(chLabel(c.key))} ${c.sharePct.toFixed(1)}% (${c.hits.toLocaleString(loc)})"></i>`
        ).join('')}
      </div>
      <div class="share-legend">
        ${report.channelBreakdown.filter(c => c.hits > 0).map(c =>
          `<span class="share-chip"><i class="${channelTone(c.key, c.os)}"></i><b>${esc(chLabel(c.key))}</b><em>${c.sharePct.toFixed(1)}%</em>${c.multiplierVsAnchor !== null ? `<small>${fmtMul(c.multiplierVsAnchor)}</small>` : ''}</span>`
        ).join('')}
      </div>`
    : `<p class="hint">${l('暂无渠道请求样本，客户端正常拉取问卷后将自动形成比例分布。', 'No channel hits yet. Proportions appear automatically as apps fetch polls.')}</p>`;

  const stabilityLine = ws.totalHits > 0 || s7.totalHits > 0 || s30.totalHits > 0
    ? `<div class="share-stability">
        <span><b>${l(`当前 ${days} 天`, `${days}d`)}</b> iOS ${fmtPct(ws.iosPct)} : Android ${fmtPct(ws.androidPct)}${ws.totalToAnchorMultiplier !== null ? ` · ${l('总/主锚点', 'Total/Anchor')} ${fmtMul(ws.totalToAnchorMultiplier)}` : ''}</span>
        <span><b>${l('近 7 天', '7d')}</b> iOS ${fmtPct(s7.iosPct)} : Android ${fmtPct(s7.androidPct)}${s7.totalToAnchorMultiplier !== null ? ` · ${fmtMul(s7.totalToAnchorMultiplier)}` : ''}</span>
        <span><b>${l('近 30 天', '30d')}</b> iOS ${fmtPct(s30.iosPct)} : Android ${fmtPct(s30.androidPct)}${s30.totalToAnchorMultiplier !== null ? ` · ${fmtMul(s30.totalToAnchorMultiplier)}` : ''}</span>
      </div>`
    : '';

  const ratioHeroHtml = `
    <div class="ratio-hero">
      <div class="ratio-hero-head">
        <div>
          <span class="ratio-eyebrow">${l('平台比例（iOS : Android）', 'Platform split (iOS : Android)')}</span>
          <div class="ratio-headline">
            <strong>${ws.totalHits > 0 ? `iOS ${fmtPct(ws.iosPct)} : Android ${fmtPct(ws.androidPct)}` : '—'}</strong>
            ${ws.androidToIosRatio !== null ? `<span class="ratio-pill">${l(`Android ≈ ${ws.androidToIosRatio.toFixed(2)}× iOS`, `Android ≈ ${ws.androidToIosRatio.toFixed(2)}× iOS`)}</span>` : ''}
            ${ws.totalToAnchorMultiplier !== null ? `<span class="ratio-pill ratio-pill-accent">${l(`全渠道 ≈ ${ws.totalToAnchorMultiplier.toFixed(2)}× ${anchorChName}`, `Total ≈ ${ws.totalToAnchorMultiplier.toFixed(2)}× ${anchorChName}`)}</span>` : ''}
          </div>
        </div>
        <div class="ratio-meta">
          <span>iOS ${ws.iosHits.toLocaleString(loc)}</span>
          <span>Android ${ws.androidHits.toLocaleString(loc)}</span>
          ${ws.otherHits > 0 ? `<span>${l('其他', 'Other')} ${ws.otherHits.toLocaleString(loc)}</span>` : ''}
        </div>
      </div>
      ${platformBar}
      <div class="ratio-subhead">${l(`分发渠道构成（倍数以 ${anchorChName} = 1.00× 为基准）`, `Channel composition (multipliers relative to ${anchorChName} = 1.00×)`)}</div>
      ${channelBar}
      ${stabilityLine}
    </div>`;

  // 6 Ratio-First KPI Cards
  const dauRangeSub = dauCal.range
    ? l(`区间 ${dauCal.range[0].toLocaleString(loc)}～${dauCal.range[1].toLocaleString(loc)}`, `Band ${dauCal.range[0].toLocaleString(loc)}–${dauCal.range[1].toLocaleString(loc)}`)
    : dauCal.mode === 'ios' && report.anchor && report.anchor.iosOptInPct < 100
      ? l(`Opt-in ${report.anchor.iosOptInPct}% → 全量 ${fmtNum(dauCal.fullIosAnchor)}`, `Opt-in ${report.anchor.iosOptInPct}% → ${fmtNum(dauCal.fullIosAnchor)}`)
      : '';
  const dauSub = hasDauCal
    ? [`iOS ${fmtNum(dauCal.scopedIos)} / And ${fmtNum(dauCal.scopedAndroid)}`, dauRangeSub].filter(Boolean).join(' · ')
    : dauCal.missingAnchorHits
      ? l(`等待 ${anchorChName} 样本`, `Waiting for ${anchorChName} hits`)
      : ws.totalToAnchorMultiplier !== null
        ? l(`填入 ${anchorChName} DAU 即按 ${fmtMul(ws.totalToAnchorMultiplier)} 反推`, `Enter ${anchorChName} DAU to scale by ${fmtMul(ws.totalToAnchorMultiplier)}`)
        : l('填入商店锚点即可自动换算', 'Enter store anchor below to scale');

  const wauSub = hasWauCal
    ? [`iOS ${fmtNum(wauCal.scopedIos)} / And ${fmtNum(wauCal.scopedAndroid)}`, wauCal.range ? l(`区间 ${wauCal.range[0].toLocaleString(loc)}～${wauCal.range[1].toLocaleString(loc)}`, `Band ${wauCal.range[0].toLocaleString(loc)}–${wauCal.range[1].toLocaleString(loc)}`) : ''].filter(Boolean).join(' · ')
    : l(`近 7 天比例 ${fmtPct(s7.iosPct)} : ${fmtPct(s7.androidPct)} · 样本 ${report.rolling7dHits.toLocaleString(loc)}`, `7d split ${fmtPct(s7.iosPct)} : ${fmtPct(s7.androidPct)} · ${report.rolling7dHits.toLocaleString(loc)} hits`);

  const mauSub = hasMauCal
    ? [report.stickinessPct !== null ? l(`黏性 DAU/MAU ${report.stickinessPct}%`, `DAU/MAU ${report.stickinessPct}%`) : `iOS ${fmtNum(mauCal.scopedIos)} / And ${fmtNum(mauCal.scopedAndroid)}`, mauCal.range ? l(`区间 ${mauCal.range[0].toLocaleString(loc)}～${mauCal.range[1].toLocaleString(loc)}`, `Band ${mauCal.range[0].toLocaleString(loc)}–${mauCal.range[1].toLocaleString(loc)}`) : ''].filter(Boolean).join(' · ')
    : l(`近 30 天比例 ${fmtPct(s30.iosPct)} : ${fmtPct(s30.androidPct)} · 样本 ${report.rolling30dHits.toLocaleString(loc)}`, `30d split ${fmtPct(s30.iosPct)} : ${fmtPct(s30.androidPct)} · ${report.rolling30dHits.toLocaleString(loc)} hits`);

  const reqSub = [
    l(`今日 ${report.todayHits.toLocaleString(loc)} · 昨日 ${report.yesterdayHits.toLocaleString(loc)}`, `Today ${report.todayHits.toLocaleString(loc)} · Yesterday ${report.yesterdayHits.toLocaleString(loc)}`),
    report.legacyHits > 0 && bucket === 'clean'
      ? l(`隔离计数端 ${report.legacyHits.toLocaleString(loc)} (${legacyPct}%)`, `Isolated legacy ${report.legacyHits.toLocaleString(loc)} (${legacyPct}%)`)
      : '',
  ].filter(Boolean).join(' · ');

  const kpiCards = `
    <div class="kpi-grid">
      <div class="kpi-card"><span>${l('iOS : Android 比例', 'iOS : Android ratio')}</span><b>${ws.totalHits > 0 ? `${fmtPct(ws.iosPct)} : ${fmtPct(ws.androidPct)}` : '—'}</b><small class="kpi-sub">${ws.androidToIosRatio !== null ? l(`Android 为 iOS 的 ${ws.androidToIosRatio.toFixed(2)} 倍`, `Android is ${ws.androidToIosRatio.toFixed(2)}× iOS`) : l('暂无平台样本', 'No platform hits yet')}</small></div>
      <div class="kpi-card"><span>${l(`全渠道 / ${anchorChName} 倍数`, `Total / ${anchorChName}`)}</span><b>${fmtMul(ws.totalToAnchorMultiplier)}</b><small class="kpi-sub">${ws.totalToAnchorMultiplier !== null ? l(`真实 ${anchorChName} 活跃 × ${ws.totalToAnchorMultiplier.toFixed(2)} ≈ 整体`, `${anchorChName} active × ${ws.totalToAnchorMultiplier.toFixed(2)} ≈ total`) : l(`等待 ${anchorChName} 请求样本`, `Waiting for ${anchorChName} hits`)}</small></div>
      <div class="kpi-card"><span>${l(`有效请求样本 (${days}天)`, `Discovery hits (${days}d)`)}</span><b>${report.totalHits.toLocaleString(loc)} ${fmtDelta(report.hitsDeltaPct)}</b><small class="kpi-sub">${esc(reqSub)}</small></div>
      <div class="kpi-card"><span>${l(`估算日均 DAU (${days}天)`, `Est. avg DAU (${days}d)`)}</span><b>${fmtNum(dauCal.scopedTotal)} ${fmtDelta(report.dauDeltaPct)}</b><small class="kpi-sub">${esc(dauSub)}</small></div>
      <div class="kpi-card"><span>${l('估算周活 (WAU · 7天)', 'Est. WAU (7d)')}</span><b>${fmtNum(wauCal.scopedTotal)}</b><small class="kpi-sub">${esc(wauSub)}</small></div>
      <div class="kpi-card"><span>${l('估算月活 (MAU · 30天)', 'Est. MAU (30d)')}</span><b>${fmtNum(mauCal.scopedTotal)}</b><small class="kpi-sub">${esc(mauSub)}</small></div>
    </div>`;

  // Dual-anchor cross-check strip
  const dualNotes: string[] = [];
  if (dauCal.mode === 'dual' && dauCal.range && dauCal.lambdaIos && dauCal.lambdaAndroid) {
    dualNotes.push(l(
      `DAU 双锚点 ${fmtNum(dauCal.appTotal)} vs 单锚点 ${fmtNum(dauCal.singleAnchorAppTotal)}（区间 ${dauCal.range[0].toLocaleString(loc)}～${dauCal.range[1].toLocaleString(loc)}，λ: iOS ${dauCal.lambdaIos.toFixed(2)}x / And ${dauCal.lambdaAndroid.toFixed(2)}x）`,
      `DAU dual ${fmtNum(dauCal.appTotal)} vs iOS-only ${fmtNum(dauCal.singleAnchorAppTotal)} (band ${dauCal.range[0].toLocaleString(loc)}–${dauCal.range[1].toLocaleString(loc)}, λ: iOS ${dauCal.lambdaIos.toFixed(2)}x / And ${dauCal.lambdaAndroid.toFixed(2)}x)`
    ));
  }
  if (wauCal.mode === 'dual' && wauCal.range) {
    dualNotes.push(l(
      `WAU 区间 ${wauCal.range[0].toLocaleString(loc)}～${wauCal.range[1].toLocaleString(loc)}`,
      `WAU band ${wauCal.range[0].toLocaleString(loc)}–${wauCal.range[1].toLocaleString(loc)}`
    ));
  }
  if (mauCal.mode === 'dual' && mauCal.range) {
    dualNotes.push(l(
      `MAU 区间 ${mauCal.range[0].toLocaleString(loc)}～${mauCal.range[1].toLocaleString(loc)}`,
      `MAU band ${mauCal.range[0].toLocaleString(loc)}–${mauCal.range[1].toLocaleString(loc)}`
    ));
  }
  const calibrationBandHtml = dualNotes.length
    ? `<p class="anchor-band">${l('双锚点交叉校验：', 'Dual-anchor cross-check: ')}${esc(dualNotes.join(' · '))}</p>`
    : '';

  // Daily 100% stacked proportion chart + table
  const dayRows = [...report.days].reverse().map(d => {
    const dayLabel = date(d.day) + (d.isToday ? ` <span class="tag-badge">${l('今日', 'Today')}</span>` : '');
    return `<tr><th scope="row">${dayLabel}</th><td>${fmtPct(d.iosPct)}</td><td>${fmtPct(d.androidPct)}</td><td>${fmtMul(d.totalToAnchorMultiplier)}</td>${hasDauCal ? `<td>${fmtNum(d.estDau)}</td>` : ''}<td>${d.totalHits.toLocaleString(loc)}</td><td>${d.iosHits.toLocaleString(loc)}</td><td>${d.androidHits.toLocaleString(loc)}</td></tr>`;
  }).join('');

  // Monthly & Weekly trends
  const maxMonthVal = hasMauCal
    ? Math.max(1, ...report.monthlySeries.map(m => m.estActive ?? 0))
    : Math.max(1, ...report.monthlySeries.map(m => m.hits));
  const maxWeekVal = hasWauCal
    ? Math.max(1, ...report.weeklySeries.map(w => w.estActive ?? 0))
    : Math.max(1, ...report.weeklySeries.map(w => w.hits));

  const monthRows = [...report.monthlySeries].reverse().map(m => {
    const split = m.hits > 0 ? `${fmtPct(m.iosPct)} : ${fmtPct(m.androidPct)}` : '—';
    const label = esc(m.period) + (m.isCurrent ? ` <span class="tag-badge">${l('本月', 'Now')}</span>` : '');
    return `<tr><th scope="row">${label}</th><td>${split}</td><td>${fmtMul(m.totalToAnchorMultiplier)}</td><td>${m.hits.toLocaleString(loc)}</td>${hasMauCal ? `<td>${fmtNum(m.estActive)}</td>` : ''}</tr>`;
  }).join('');

  const weekRows = [...report.weeklySeries].reverse().map(w => {
    const split = w.hits > 0 ? `${fmtPct(w.iosPct)} : ${fmtPct(w.androidPct)}` : '—';
    const label = esc(w.period) + (w.isCurrent ? ` <span class="tag-badge">${l('本周', 'Now')}</span>` : '');
    return `<tr><th scope="row">${label}</th><td>${split}</td><td>${fmtMul(w.totalToAnchorMultiplier)}</td><td>${w.hits.toLocaleString(loc)}</td>${hasWauCal ? `<td>${fmtNum(w.estActive)}</td>` : ''}</tr>`;
  }).join('');

  const osRows = report.osBreakdown.map(x =>
    `<tr><th scope="row">${esc(osLabel(x.key))}</th><td><b>${x.sharePct.toFixed(1)}%</b></td><td>${fmtMul(x.multiplierVsAnchor)}</td><td>${x.hits.toLocaleString(loc)}</td><td>${fmtNum(x.estDau)}</td><td>${fmtNum(x.estWau)}</td><td>${fmtNum(x.estMau)}</td></tr>`
  ).join('');

  const chRows = report.channelBreakdown.map(x => {
    const badge = x.isAnchor === 'ios'
      ? ` <span class="tag-badge">${l('主锚点', 'Anchor')}</span>`
      : x.isAnchor === 'android'
        ? ` <span class="tag-badge">${l('双锚点', 'Dual')}</span>`
        : '';
    return `<tr><th scope="row">${esc(chLabel(x.key))}${badge}</th><td><b>${x.sharePct.toFixed(1)}%</b></td><td>${fmtMul(x.multiplierVsAnchor)}</td><td>${x.hits.toLocaleString(loc)}</td><td>${fmtNum(x.estDau)}</td><td>${fmtNum(x.estWau)}</td><td>${fmtNum(x.estMau)}</td></tr>`;
  }).join('');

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
        `商店锚点反推（已配置 · ${chLabel(iosAnchorDefault)} Opt-in ${anchor!.iosOptInPct}%${anchor!.androidDau || anchor!.androidWau || anchor!.androidMau ? ` + ${chLabel(andAnchorDefault)} 双锚点` : ''} · 更新于 ${fmtDate(anchor!.updatedAt, loc)}）`,
        `Store anchor calibration (active · ${chLabel(iosAnchorDefault)} Opt-in ${anchor!.iosOptInPct}%${anchor!.androidDau || anchor!.androidWau || anchor!.androidMau ? ` + ${chLabel(andAnchorDefault)} dual` : ''} · Updated ${fmtDate(anchor!.updatedAt, loc)})`
      )
    : l('商店锚点反推（可选：填入 App Store Connect / Google Play 真实活跃，按上方比例自动换算 DAU / WAU / MAU）', 'Store anchor calibration (optional: enter App Store Connect / Google Play active counts to scale ratios into DAU / WAU / MAU)');

  const anchorPanel = selectedApp
    ? `<section class="panel" id="anchor-calibration">
        <details class="anchor-details"${hasAnyAnchor ? '' : ''}>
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
        <div class="section-head"><h2>${l('按应用配置商店锚点', 'Configure store anchors per app')}</h2></div>
        <p class="hint">${l('选择单个应用后可录入该应用的 App Store Connect（及可选 Google Play）真实活跃数，按上方渠道比例自动换算 DAU / WAU / MAU：', 'Pick an app to enter its App Store Connect (and optional Google Play) active counts and scale the ratios above into DAU / WAU / MAU:')}</p>
        <div class="pill-bar">${reg.apps.map(a => `<a class="btn small" href="${buildPath('/admin/apps', { app: a.slug })}">${esc(a.name)} →</a>`).join('')}</div>
      </section>`;

  const osOptions: [string, string][] = [['', l('全部平台', 'All platforms')], ['iOS', 'iOS'], ['Android', 'Android']];
  if (selectedOs === 'Other' || ws.otherHits > 0 || report.osBreakdown.some(x => x.key === 'Other')) {
    osOptions.push(['Other', l('其他', 'Other')]);
  }
  const hasFilter = !!(selectedApp || selectedOs || selectedChannel);
  const showBucketToggle = report.legacyHits > 0 || bucket === 'all';

  return `${back(loc)}<div class="title-row"><div class="heading"><h1>${l('应用统计与渠道占比', 'App metrics & channel ratios')}</h1><p>${l('零设备 ID、零 IP 指纹：按已注册应用与渠道统计发现接口请求比例，并支持配合商店锚点反推活跃规模，或切换查看客户端匿名计数模式。', 'Zero device IDs or IP fingerprints: tracks per-channel discovery ratios with optional store-anchor active estimation, alongside client-counted anonymous batch mode.')}</p></div>
    <div class="ws-head-tools">
      <nav class="segments ws-segments" aria-label="${l('统计模式', 'Metrics mode')}">
        <a href="${buildPath('/admin/apps', { mode: 'ratio' })}" aria-current="true">${l('渠道占比与反推', 'Channel ratios')}</a>
        <a href="${buildPath('/admin/apps', { mode: 'activity' })}">${l('客户端匿名计数', 'Client-counted')}</a>
      </nav>
      <nav class="segments ws-segments" aria-label="${l('时间范围', 'Time period')}">${[7, 14, 30, 90].map(n => `<a href="${buildPath('/admin/apps', { days: n })}"${days === n ? ' aria-current="true"' : ''}>${n} ${l('天', 'd')}</a>`).join('')}</nav>
      ${showBucketToggle ? `<nav class="segments ws-segments" aria-label="${l('请求口径', 'Request bucket')}"><a href="${buildPath('/admin/apps', { bucket: 'clean' })}"${bucket === 'clean' ? ' aria-current="true"' : ''}>${l('仅纯净请求', 'Clean only')}</a><a href="${buildPath('/admin/apps', { bucket: 'all' })}"${bucket === 'all' ? ' aria-current="true"' : ''}>${l('全部', 'All')}</a></nav>` : ''}
      <a class="btn small" href="${buildPath('/admin/apps/export')}">${l('导出 CSV ↓', 'Export CSV ↓')}</a>
    </div></div>
    ${notice(message, loc)}${modeHintHtml}
    <section class="panel"><form method="get" action="/admin/apps" class="ws-filter-form" data-auto-select>${hidden('lang', loc)}${days !== 7 ? hidden('days', String(days)) : ''}${bucket === 'all' ? hidden('bucket', 'all') : ''}
      ${field(l('应用', 'App'), select('app', [['', l('全部已注册应用', 'All apps')], ...tagChoices(reg.apps)], selectedApp))}
      ${field(l('平台', 'Platform'), select('os', osOptions, selectedOs))}
      ${field(l('分发渠道', 'Channel'), select('channel', [['', l('全部渠道', 'All channels')], ...tagChoices(reg.channels)], selectedChannel))}
      <button class="btn small ws-apply">${l('应用筛选', 'Apply')}</button>${hasFilter ? `<a class="text-btn" href="${buildPath('/admin/apps', { app: '', os: '', channel: '' })}">${l('重置', 'Reset')}</a>` : ''}</form>
      ${ratioHeroHtml}${kpiCards}${calibrationBandHtml}</section>
    ${anchorPanel}
    <section class="panel"><div class="section-head"><h2>${l('每日 iOS : Android 比例走势（UTC）', 'Daily iOS : Android share trend (UTC)')}</h2><span class="hint">${esc(scopeParts.join(' · '))}</span></div>
      <p class="hint">${l('每根柱子代表当日 100% 请求构成（下方黄色为 iOS 占比、上方绿色为 Android 占比），悬停可查看精确百分比、相对主锚点倍数与当日请求数。', 'Each column shows 100% of that day’s requests (gold bottom: iOS %, green top: Android %). Hover for exact percentages, anchor multipliers and counts.')}</p>
      <div class="legend ratio-legend"><span><i class="seg-ios"></i>iOS %</span><span><i class="seg-android"></i>Android %</span></div>
      <div class="ratio-trend" aria-hidden="true">${report.days.map(d => {
        const tip = [
          date(d.day),
          d.totalHits > 0 ? `iOS ${fmtPct(d.iosPct)} : Android ${fmtPct(d.androidPct)}` : l('无样本', 'No hits'),
          d.totalToAnchorMultiplier !== null ? `${l('全渠道', 'Total')} ${fmtMul(d.totalToAnchorMultiplier)}` : '',
          `${l('请求', 'Hits')} ${d.totalHits}`,
          hasDauCal ? `${l('估算 DAU', 'Est. DAU')} ${fmtNum(d.estDau)}` : '',
        ].filter(Boolean).join(' · ');
        return `<div title="${esc(tip)}"${d.totalHits === 0 ? ' class="is-empty"' : ''}>${d.otherHits > 0 ? `<i class="seg-other" style="flex:${d.otherHits} 1 0%"></i>` : ''}${d.androidHits > 0 ? `<i class="seg-android" style="flex:${d.androidHits} 1 0%"></i>` : ''}${d.iosHits > 0 ? `<i class="seg-ios" style="flex:${d.iosHits} 1 0%"></i>` : ''}</div>`;
      }).join('')}</div>
      ${report.days.length ? `<div class="trend-axis"><span>${date(report.days[0].day)}</span><span>${date(report.days[report.days.length - 1].day)}</span></div>` : ''}
      <details open><summary>${l('每日比例与明细表（UTC）', 'Daily ratio & volume table (UTC)')}</summary><div class="table-frame scroll"><table><thead><tr><th>${l('日期', 'Date')}</th><th>iOS %</th><th>Android %</th><th>${l(`总/${anchorChName}`, `Total/${anchorChName}`)}</th>${hasDauCal ? `<th>${l('估算 DAU', 'Est. DAU')}</th>` : ''}<th>${l('有效请求', 'Hits')}</th><th>iOS</th><th>Android</th></tr></thead><tbody>${dayRows}</tbody></table></div></details></section>
    <div class="reg-grid">
      <section class="panel"><div class="section-head"><h2>${l('分发渠道占比与放大倍数', 'Channel shares & multipliers')}</h2></div>
        ${report.channelBreakdown.length
          ? report.channelBreakdown.map(x => bar(chLabel(x.key), x.hits, x.sharePct, [x.multiplierVsAnchor !== null ? fmtMul(x.multiplierVsAnchor) : '', x.estDau !== null ? l(`DAU ${x.estDau.toLocaleString(loc)}`, `DAU ${x.estDau.toLocaleString(loc)}`) : ''].filter(Boolean).join(' · ') || undefined)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('渠道', 'Channel')}</th><th>${l('占比', 'Share')}</th><th>${l(`相对 ${anchorChName}`, `vs ${anchorChName}`)}</th><th>${l('请求数', 'Hits')}</th><th>${l('估算 DAU', 'Est. DAU')}</th><th>${l('估算 WAU', 'Est. WAU')}</th><th>${l('估算 MAU', 'Est. MAU')}</th></tr></thead><tbody>${chRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无渠道请求记录', 'No channel requests yet')}</p>`}</section>
      <section class="panel"><div class="section-head"><h2>${l('平台分布与估算规模', 'Platform share & estimates')}</h2></div>
        ${report.osBreakdown.length
          ? report.osBreakdown.map(x => bar(osLabel(x.key), x.hits, x.sharePct, [x.multiplierVsAnchor !== null ? fmtMul(x.multiplierVsAnchor) : '', x.estDau !== null ? l(`DAU ${x.estDau.toLocaleString(loc)}`, `DAU ${x.estDau.toLocaleString(loc)}`) : ''].filter(Boolean).join(' · ') || undefined)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('平台', 'Platform')}</th><th>${l('占比', 'Share')}</th><th>${l(`相对 ${anchorChName}`, `vs ${anchorChName}`)}</th><th>${l('请求数', 'Hits')}</th><th>${l('估算 DAU', 'Est. DAU')}</th><th>${l('估算 WAU', 'Est. WAU')}</th><th>${l('估算 MAU', 'Est. MAU')}</th></tr></thead><tbody>${osRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无平台请求记录', 'No platform requests yet')}</p>`}</section>
    </div>
    <div class="reg-grid">
      <section class="panel"><div class="section-head"><h2>${l('月度比例与走势（近 6 个月）', 'Monthly ratio & trend (6m)')}</h2><span class="hint">${l(`近 30 天 iOS ${fmtPct(s30.iosPct)} : And ${fmtPct(s30.androidPct)}`, `30d iOS ${fmtPct(s30.iosPct)} : And ${fmtPct(s30.androidPct)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.monthlySeries.map(m => {
          const v = hasMauCal ? (m.estActive ?? 0) : m.hits;
          const tip = `${m.period} · iOS ${fmtPct(m.iosPct)} : And ${fmtPct(m.androidPct)} · ${l('请求', 'Hits')} ${m.hits}${hasMauCal ? ` · MAU ${fmtNum(m.estActive)}` : ''}`;
          return `<div title="${esc(tip)}"><i style="height:${v > 0 ? Math.max(6, Math.round(v * 100 / maxMonthVal)) : 0}%"></i><span>${loc === 'en' ? esc(m.period.slice(5)) : `${Number(m.period.slice(5))}月`}</span></div>`;
        }).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('月份', 'Month')}</th><th>iOS : And</th><th>${l('总/锚点', 'Total/Anchor')}</th><th>${l('请求数', 'Hits')}</th>${hasMauCal ? `<th>${l('估算 MAU', 'Est. MAU')}</th>` : ''}</tr></thead><tbody>${monthRows}</tbody></table></div></section>
      <section class="panel"><div class="section-head"><h2>${l('周度比例与走势（近 8 周）', 'Weekly ratio & trend (8w)')}</h2><span class="hint">${l(`近 7 天 iOS ${fmtPct(s7.iosPct)} : And ${fmtPct(s7.androidPct)}`, `7d iOS ${fmtPct(s7.iosPct)} : And ${fmtPct(s7.androidPct)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.weeklySeries.map(w => {
          const v = hasWauCal ? (w.estActive ?? 0) : w.hits;
          const tip = `${w.period} · iOS ${fmtPct(w.iosPct)} : And ${fmtPct(w.androidPct)} · ${l('请求', 'Hits')} ${w.hits}${hasWauCal ? ` · WAU ${fmtNum(w.estActive)}` : ''}`;
          return `<div title="${esc(tip)}"><i style="height:${v > 0 ? Math.max(6, Math.round(v * 100 / maxWeekVal)) : 0}%"></i><span>${esc(w.period.slice(5))}</span></div>`;
        }).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('自然周', 'ISO week')}</th><th>iOS : And</th><th>${l('总/锚点', 'Total/Anchor')}</th><th>${l('请求数', 'Hits')}</th>${hasWauCal ? `<th>${l('估算 WAU', 'Est. WAU')}</th>` : ''}</tr></thead><tbody>${weekRows}</tbody></table></div></section>
    </div>
    ${pollReachSection(loc, report.pollStats, chLabel)}`;
}

/** 模式二：客户端匿名批次计数视图（完整保留 DAU / WAU / MAU / 打开次数 / 离线补报报表） */
export function appClientActivityHtml(
  loc: Locale,
  report: ClientActivityReport,
  reg: Registry,
  filters: AppDashboardFilters,
  message?: string,
) {
  const l = words(loc);
  const { app: selectedApp, channel: selectedChannel, os: selectedOs, days } = filters;
  const appNames = new Map(reg.apps.map(x => [x.slug, x.name]));
  const channelNames = new Map(reg.channels.map(x => [x.slug, x.name]));
  const buildPath = makePathBuilder(loc, filters);
  const fmtAvg = (v: number) => (v > 0 ? v.toFixed(1) : '0');
  const osLabel = (k: string) => k === 'Other' ? l('其他', 'Other') : k;
  const chLabel = (k: string) => k === 'unknown' ? l('未标渠道', 'No channel') : (channelNames.get(k) ?? k);
  const date = (d: string) => fmtDate(Date.parse(d + 'T00:00:00Z') / 1000, loc, true);
  const bar = (label: string, primary: number, percent: number, secondary?: string) =>
    `<div class="result-row"><div><span>${esc(label)}</span><small>${primary.toLocaleString(loc)} · ${percent}%${secondary ? ' · ' + esc(secondary) : ''}</small></div><div class="track"><i style="width:${Math.min(percent, 100)}%"></i></div></div>`;

  const osTotal = report.osBreakdown.reduce((sum, x) => sum + x.estDau, 0);
  const iosEntry = report.osBreakdown.find(x => x.key === 'iOS');
  const androidEntry = report.osBreakdown.find(x => x.key === 'Android');
  const iosDauSum = iosEntry?.estDau ?? 0;
  const androidDauSum = androidEntry?.estDau ?? 0;
  const mobileDauTotal = iosDauSum + androidDauSum;
  const ratioText = mobileDauTotal
    ? `${(iosDauSum * 100 / mobileDauTotal).toFixed(1)}% : ${(androidDauSum * 100 / mobileDauTotal).toFixed(1)}%`
    : '—';
  const iosOpensSum = iosEntry?.opens ?? 0;
  const androidOpensSum = androidEntry?.opens ?? 0;
  const mobileOpensTotal = iosOpensSum + androidOpensSum;
  const opensRatioSub = mobileOpensTotal
    ? l(
        `打开比 ${(iosOpensSum * 100 / mobileOpensTotal).toFixed(1)}% : ${(androidOpensSum * 100 / mobileOpensTotal).toFixed(1)}%`,
        `Opens ${(iosOpensSum * 100 / mobileOpensTotal).toFixed(1)}% : ${(androidOpensSum * 100 / mobileOpensTotal).toFixed(1)}%`
      )
    : l('暂无平台样本', 'No platform data yet');

  const chTotal = report.channelBreakdown.reduce((sum, x) => sum + x.estDau, 0);
  const maxDayDau = Math.max(1, ...report.days.map(d => d.totalDau));
  const maxDayOpens = Math.max(1, ...report.days.map(d => d.opens));
  const maxMonthActive = Math.max(1, ...report.monthlySeries.map(m => m.active));
  const maxWeekActive = Math.max(1, ...report.weeklySeries.map(w => w.active));

  const scopeParts = [
    selectedApp ? (appNames.get(selectedApp) ?? selectedApp) : l('全部应用', 'All apps'),
    selectedOs ? osLabel(selectedOs) : '',
    selectedChannel ? chLabel(selectedChannel) : '',
    `${days} ${l('天', 'days')}`,
  ].filter(Boolean);

  const dayRows = [...report.days].reverse().map(d => {
    const avg = d.totalDau > 0 ? fmtAvg(d.opens / d.totalDau) : '—';
    return `<tr><th scope="row">${date(d.day)}</th><td>${d.totalDau.toLocaleString(loc)}</td><td>${d.opens.toLocaleString(loc)}</td><td>${avg}</td><td>${d.iosDau.toLocaleString(loc)}</td><td>${d.androidDau.toLocaleString(loc)}</td><td>${d.requests.toLocaleString(loc)}</td></tr>`;
  }).join('');

  const monthRows = [...report.monthlySeries].reverse().map(m => {
    const avg = m.active > 0 ? fmtAvg(m.opens / m.active) : '—';
    const mob = m.iosActive + m.androidActive;
    const split = mob > 0 ? `${Math.round(m.iosActive * 100 / mob)}:${Math.round(m.androidActive * 100 / mob)}` : '—';
    return `<tr><th scope="row">${esc(m.period)}</th><td>${m.active.toLocaleString(loc)}</td><td>${m.opens.toLocaleString(loc)}</td><td>${avg}</td><td>${split}</td></tr>`;
  }).join('');

  const weekRows = [...report.weeklySeries].reverse().map(w => {
    const avg = w.active > 0 ? fmtAvg(w.opens / w.active) : '—';
    return `<tr><th scope="row">${esc(w.period)}</th><td>${w.active.toLocaleString(loc)}</td><td>${w.opens.toLocaleString(loc)}</td><td>${avg}</td></tr>`;
  }).join('');

  const osRows = report.osBreakdown.map(x => {
    const share = osTotal ? (x.estDau * 100 / osTotal).toFixed(1) + '%' : '—';
    return `<tr><th scope="row">${esc(osLabel(x.key))}</th><td>${x.estDau.toLocaleString(loc)}</td><td>${share}</td><td>${x.opens.toLocaleString(loc)}</td><td>${fmtAvg(x.avgOpensPerUser)}</td></tr>`;
  }).join('');

  const chRows = report.channelBreakdown.map(x => {
    const share = chTotal ? (x.estDau * 100 / chTotal).toFixed(1) + '%' : '—';
    return `<tr><th scope="row">${esc(chLabel(x.key))}</th><td>${x.estDau.toLocaleString(loc)}</td><td>${share}</td><td>${x.opens.toLocaleString(loc)}</td><td>${fmtAvg(x.avgOpensPerUser)}</td><td>${(x.monthMau ?? 0).toLocaleString(loc)}</td></tr>`;
  }).join('');

  const osOptions: [string, string][] = [['', l('全部平台', 'All platforms')], ['iOS', 'iOS'], ['Android', 'Android']];
  if (selectedOs === 'Other' || report.osBreakdown.some(x => x.key === 'Other')) {
    osOptions.push(['Other', l('其他', 'Other')]);
  }
  const hasFilter = !!(selectedApp || selectedOs || selectedChannel);
  const emptyHint = report.totalOpens === 0 && report.totalRequests === 0 && report.hasRatioData
    ? `<p class="notice ws-notice">${l('当前窗口暂无客户端匿名批次上报记录，但检测到纯净发现接口请求数据。', 'No client-counted activity batches in this window, but clean channel ratio data is available.')} <a class="text-btn" href="${buildPath('/admin/apps', { mode: 'ratio' })}">${l('切换到渠道占比与反推模式', 'Switch to Channel ratios mode')} →</a></p>`
    : '';

  return `${back(loc)}<div class="title-row"><div class="heading"><h1>${l('应用活度与使用报表', 'App activity & usage report')}</h1><p>${l('客户端匿名批次模式：由接入该模式的客户端在本地按自然日 / 周 / 月去重并汇总离线打开次数，随投票发现接口顺路匿名累加。', 'Client-counted batch mode: apps opting into local calendar day/week/month counters report anonymous aggregate batches with offline backfill via poll discovery.')}</p></div>
    <div class="ws-head-tools">
      <nav class="segments ws-segments" aria-label="${l('统计模式', 'Metrics mode')}">
        <a href="${buildPath('/admin/apps', { mode: 'ratio' })}">${l('渠道占比与反推', 'Channel ratios')}</a>
        <a href="${buildPath('/admin/apps', { mode: 'activity' })}" aria-current="true">${l('客户端匿名计数', 'Client-counted')}</a>
      </nav>
      <nav class="segments ws-segments" aria-label="${l('时间范围', 'Time period')}">${[7, 14, 30, 90].map(n => `<a href="${buildPath('/admin/apps', { days: n })}"${days === n ? ' aria-current="true"' : ''}>${n} ${l('天', 'd')}</a>`).join('')}</nav>
      <a class="btn small" href="${buildPath('/admin/apps/export')}">${l('导出 CSV ↓', 'Export CSV ↓')}</a>
    </div></div>
    ${notice(message, loc)}${emptyHint}
    <section class="panel"><form method="get" action="/admin/apps" class="ws-filter-form" data-auto-select>${hidden('lang', loc)}${hidden('mode', 'activity')}${days !== 7 ? hidden('days', String(days)) : ''}
      ${field(l('应用', 'App'), select('app', [['', l('全部已注册应用', 'All apps')], ...tagChoices(reg.apps)], selectedApp))}
      ${field(l('平台', 'Platform'), select('os', osOptions, selectedOs))}
      ${field(l('分发渠道', 'Channel'), select('channel', [['', l('全部渠道', 'All channels')], ...tagChoices(reg.channels)], selectedChannel))}
      <button class="btn small ws-apply">${l('应用筛选', 'Apply')}</button>${hasFilter ? `<a class="text-btn" href="${buildPath('/admin/apps', { app: '', os: '', channel: '' })}">${l('重置', 'Reset')}</a>` : ''}</form>
      <div class="kpi-grid">
        <div class="kpi-card"><span>${l('今日日活 (DAU)', 'Today DAU')}</span><b>${report.todayDau.toLocaleString(loc)}</b><small class="kpi-sub">${l(`昨日 ${report.yesterdayDau.toLocaleString(loc)} · iOS ${report.todayIosDau} / Android ${report.todayAndroidDau}`, `Yesterday ${report.yesterdayDau.toLocaleString(loc)} · iOS ${report.todayIosDau} / Android ${report.todayAndroidDau}`)}</small></div>
        <div class="kpi-card"><span>${l('今日打开次数', 'Today opens')}</span><b>${report.todayOpens.toLocaleString(loc)}</b><small class="kpi-sub">${l(`人均 ${fmtAvg(report.todayAvgOpens)} 次 · 昨日 ${report.yesterdayOpens.toLocaleString(loc)}`, `${fmtAvg(report.todayAvgOpens)}/user · Yesterday ${report.yesterdayOpens.toLocaleString(loc)}`)}</small></div>
        <div class="kpi-card"><span>${l('本周周活 (WAU)', 'This week WAU')}</span><b>${report.thisWeekWau.toLocaleString(loc)}</b><small class="kpi-sub">${esc(report.thisWeekKey)} · ${l(`累计打开 ${report.thisWeekOpens.toLocaleString(loc)}`, `${report.thisWeekOpens.toLocaleString(loc)} opens`)}</small></div>
        <div class="kpi-card"><span>${l('本月月活 (MAU)', 'This month MAU')}</span><b>${report.thisMonthMau.toLocaleString(loc)}</b><small class="kpi-sub">${esc(report.thisMonthKey)} · ${report.stickinessPct !== null ? l(`黏性 DAU/MAU ${report.stickinessPct}%`, `DAU/MAU ${report.stickinessPct}%`) : l(`累计打开 ${report.thisMonthOpens.toLocaleString(loc)}`, `${report.thisMonthOpens.toLocaleString(loc)} opens`)}</small></div>
        <div class="kpi-card"><span>${l(`期均日活 (${days}天)`, `Avg DAU (${days}d)`)}</span><b>${report.avgDau.toLocaleString(loc)} ${fmtDelta(report.dauDeltaPct)}</b><small class="kpi-sub">${l(`日均打开 ${report.avgDailyOpens.toLocaleString(loc)} · 人均 ${fmtAvg(report.avgOpensPerUser)} 次`, `Avg ${report.avgDailyOpens.toLocaleString(loc)} opens/d · ${fmtAvg(report.avgOpensPerUser)}/user`)}</small></div>
        <div class="kpi-card"><span>${l('iOS : Android 比例', 'iOS : Android')}</span><b>${ratioText}</b><small class="kpi-sub">${esc(opensRatioSub)}</small></div>
      </div></section>
    <section class="panel"><div class="section-head"><h2>${l('每日日活与打开趋势（UTC）', 'Daily DAU & opens trend (UTC)')}</h2><span class="hint">${esc(scopeParts.join(' · '))}</span></div>
      <p class="hint">${l('柱高按各自最大值归一化展示（黄色为日活 DAU，灰色为每日打开次数，悬停可看精确数值与人均打开）。离线打开会在下次联网后自动补归到对应日期。', 'Bars are normalized per series (gold: DAU, gray: daily opens; hover for exact values). Offline opens backfill to their original UTC day on next sync.')}</p>
      <div class="legend"><span><i></i>${l('日活 (DAU)', 'DAU')}</span><span><i></i>${l('每日打开次数', 'Daily opens')}</span></div>
      <div class="trend" aria-hidden="true">${report.days.map(d => {
        const avg = d.totalDau > 0 ? fmtAvg(d.opens / d.totalDau) : '0';
        const dauH = d.totalDau > 0 ? Math.max(4, Math.round(d.totalDau * 100 / maxDayDau)) : 0;
        const openH = d.opens > 0 ? Math.max(4, Math.round(d.opens * 100 / maxDayOpens)) : 0;
        return `<div title="${date(d.day)} · DAU ${d.totalDau} (iOS ${d.iosDau} / Android ${d.androidDau}) · ${l('打开', 'Opens')} ${d.opens} (${l('人均', 'Avg')} ${avg}) · ${l('拉取', 'Req')} ${d.requests}"><i style="height:${dauH}%"></i><i style="height:${openH}%"></i></div>`;
      }).join('')}</div>
      ${report.days.length ? `<div class="trend-axis"><span>${date(report.days[0].day)}</span><span>${date(report.days[report.days.length - 1].day)}</span></div>` : ''}
      <details open><summary>${l('每日明细表（UTC）', 'Daily breakdown table (UTC)')}</summary><div class="table-frame scroll"><table><thead><tr><th>${l('日期', 'Date')}</th><th>${l('日活', 'DAU')}</th><th>${l('打开次数', 'Opens')}</th><th>${l('人均打开', 'Opens/DAU')}</th><th>iOS</th><th>Android</th><th>${l('拉取次数', 'Requests')}</th></tr></thead><tbody>${dayRows}</tbody></table></div></details></section>
    <div class="reg-grid">
      <section class="panel"><div class="section-head"><h2>${l('月活走势（MAU · 近 6 个月）', 'Monthly active (MAU · 6m)')}</h2><span class="hint">${l(`本月 ${report.thisMonthMau.toLocaleString(loc)}`, `Current ${report.thisMonthMau.toLocaleString(loc)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.monthlySeries.map(m => `<div title="${esc(m.period)} · MAU ${m.active} · ${l('打开', 'Opens')} ${m.opens}"><i style="height:${m.active > 0 ? Math.max(6, Math.round(m.active * 100 / maxMonthActive)) : 0}%"></i><span>${loc === 'en' ? esc(m.period.slice(5)) : `${Number(m.period.slice(5))}月`}</span></div>`).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('月份', 'Month')}</th><th>MAU</th><th>${l('月打开', 'Opens')}</th><th>${l('月人均', 'Opens/MAU')}</th><th>iOS:And</th></tr></thead><tbody>${monthRows}</tbody></table></div></section>
      <section class="panel"><div class="section-head"><h2>${l('周活走势（WAU · 近 8 周）', 'Weekly active (WAU · 8w)')}</h2><span class="hint">${l(`本周 ${report.thisWeekWau.toLocaleString(loc)}`, `Current ${report.thisWeekWau.toLocaleString(loc)}`)}</span></div>
        <div class="mini-trend" aria-hidden="true">${report.weeklySeries.map(w => `<div title="${esc(w.period)} · WAU ${w.active} · ${l('打开', 'Opens')} ${w.opens}"><i style="height:${w.active > 0 ? Math.max(6, Math.round(w.active * 100 / maxWeekActive)) : 0}%"></i><span>${esc(w.period.slice(5))}</span></div>`).join('')}</div>
        <div class="table-frame scroll"><table><thead><tr><th>${l('自然周', 'ISO week')}</th><th>WAU</th><th>${l('周打开', 'Opens')}</th><th>${l('周人均', 'Opens/WAU')}</th></tr></thead><tbody>${weekRows}</tbody></table></div></section>
    </div>
    <div class="reg-grid">
      <section class="panel"><h2>${l('平台分布与使用频次', 'Platform split & engagement')}</h2>
        ${report.osBreakdown.length
          ? report.osBreakdown.map(x => bar(osLabel(x.key), x.estDau, osTotal ? Math.round(x.estDau * 100 / osTotal) : 0, `${x.opens.toLocaleString(loc)} ${l('次打开', 'opens')} · ${l('人均', 'avg')} ${fmtAvg(x.avgOpensPerUser)}`)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('平台', 'Platform')}</th><th>${l('累计日活', 'Sum DAU')}</th><th>${l('占比', 'Share')}</th><th>${l('打开次数', 'Opens')}</th><th>${l('人均打开', 'Opens/DAU')}</th></tr></thead><tbody>${osRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无平台记录', 'No platform activity yet')}</p>`}</section>
      <section class="panel"><h2>${l('分发渠道占比与月活', 'Distribution channels & MAU')}</h2>
        ${report.channelBreakdown.length
          ? report.channelBreakdown.map(x => bar(chLabel(x.key), x.estDau, chTotal ? Math.round(x.estDau * 100 / chTotal) : 0, `${x.opens.toLocaleString(loc)} ${l('次打开', 'opens')}`)).join('') +
            `<div class="table-frame scroll ws-subtable"><table><thead><tr><th>${l('渠道', 'Channel')}</th><th>${l('累计日活', 'Sum DAU')}</th><th>${l('占比', 'Share')}</th><th>${l('打开次数', 'Opens')}</th><th>${l('人均', 'Avg')}</th><th>${l('本月 MAU', 'Month MAU')}</th></tr></thead><tbody>${chRows}</tbody></table></div>`
          : `<p class="empty">${l('暂无渠道记录', 'No channel activity yet')}</p>`}</section>
    </div>
    ${pollReachSection(loc, report.pollStats, chLabel)}`;
}
