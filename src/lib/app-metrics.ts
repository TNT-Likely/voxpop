import { isoWeekKey } from './util';

export type AppMetricsMode = 'ratio' | 'activity';
export type AppFeedBucket = 'clean' | 'legacy';
export type AppBucketFilter = 'clean' | 'all';
export type CalibrationMode = 'none' | 'ios' | 'android' | 'dual';

export interface AppFeedDailyRow {
  day: string;
  app: string;
  channel: string;
  os: string;
  bucket: AppFeedBucket;
  hits: number;
}

export interface AppActivityAnchor {
  app: string;
  iosChannel: string;
  androidChannel: string;
  iosOptInPct: number;
  iosDau: number;
  iosWau: number;
  iosMau: number;
  androidDau: number;
  androidWau: number;
  androidMau: number;
  note: string;
  updatedAt: number;
}

export interface PlatformShare {
  totalHits: number;
  iosHits: number;
  androidHits: number;
  otherHits: number;
  /** 占总请求百分比（保留 1 位小数） */
  iosPct: number | null;
  androidPct: number | null;
  otherPct: number | null;
  /** Android / iOS 请求倍数（保留 2 位小数） */
  androidToIosRatio: number | null;
  /** 全渠道 / 主锚点渠道（默认 appstore）放大倍数（保留 2 位小数） */
  totalToAnchorMultiplier: number | null;
  anchorChannel: string;
  anchorHits: number;
}

export interface PeriodCalibration {
  mode: CalibrationMode;
  iosAnchorChannel: string;
  androidAnchorChannel: string;
  /** iOS 锚点按 Opt-in 比例折算后的全量活跃数（未配置或无样本为 null） */
  fullIosAnchor: number | null;
  /** Android（如 Google Play）锚点活跃数 */
  androidAnchor: number | null;
  /** 参考窗口内有效天数（用于换算全周期 λ） */
  refDays: number;
  /** 参考窗口选中的具体 UTC 日期列表（保证分渠道汇总与标定完全同源） */
  refDayKeys: string[];
  /** iOS 锚点单活跃用户的周期请求系数（次/活跃/周期，保留浮点精度） */
  lambdaIos: number | null;
  /** Android 锚点单活跃用户的周期请求系数（双锚点时独立标定，保留浮点精度） */
  lambdaAndroid: number | null;
  /** 全应用校准后总估算活跃数 */
  appTotal: number | null;
  /** 双锚点时仅用 iOS 单锚点推算的总活跃数（用于给出参考区间） */
  singleAnchorAppTotal: number | null;
  /** 双锚点估算区间 [min, max] */
  range: [number, number] | null;
  /** 仅按当前筛选范围聚合的估算活跃数 */
  scopedTotal: number | null;
  scopedIos: number | null;
  scopedAndroid: number | null;
  scopedOther: number | null;
  /** 配置了锚点但参考窗口内锚点渠道尚无请求数据 */
  missingAnchorHits: boolean;
}

export interface AppRatioDay {
  day: string;
  iosHits: number;
  androidHits: number;
  otherHits: number;
  totalHits: number;
  legacyHits: number;
  anchorHits: number;
  iosPct: number | null;
  androidPct: number | null;
  totalToAnchorMultiplier: number | null;
  iosEstDau: number | null;
  androidEstDau: number | null;
  otherEstDau: number | null;
  estDau: number | null;
  isToday: boolean;
}

export interface AppRatioPeriodPoint {
  period: string;
  hits: number;
  iosHits: number;
  androidHits: number;
  otherHits: number;
  anchorHits: number;
  iosPct: number | null;
  androidPct: number | null;
  totalToAnchorMultiplier: number | null;
  estActive: number | null;
  iosEstActive: number | null;
  androidEstActive: number | null;
  isCurrent: boolean;
}

export interface AppRatioBreakdown {
  key: string;
  os?: string;
  hits: number;
  /** 占当前范围总请求百分比（保留 1 位小数） */
  sharePct: number;
  /** 相对主锚点渠道（默认 appstore）的请求倍数（保留 2 位小数） */
  multiplierVsAnchor: number | null;
  estDau: number | null;
  estWau: number | null;
  estMau: number | null;
  isAnchor?: 'ios' | 'android';
}

export interface AppActivityPollStat {
  id: string;
  title: string;
  status: string;
  channels: string;
  close_at: number | null;
  pageviews: number;
  responses: number;
}

export interface AppRatioReport {
  bucket: AppBucketFilter;
  anchorChannel: string;
  windowShare: PlatformShare;
  rolling7dShare: PlatformShare;
  rolling30dShare: PlatformShare;
  days: AppRatioDay[];
  todayDay: string;
  todayHits: number;
  yesterdayHits: number;
  todayIosHits: number;
  todayAndroidHits: number;
  totalHits: number;
  legacyHits: number;
  avgDailyHits: number;
  prevAvgDailyHits: number;
  hitsDeltaPct: number | null;
  rolling7dHits: number;
  rolling30dHits: number;
  thisWeekKey: string;
  thisMonthKey: string;
  anchor: AppActivityAnchor | null;
  dauCalibration: PeriodCalibration;
  wauCalibration: PeriodCalibration;
  mauCalibration: PeriodCalibration;
  prevEstDau: number | null;
  dauDeltaPct: number | null;
  stickinessPct: number | null;
  weeklySeries: AppRatioPeriodPoint[];
  monthlySeries: AppRatioPeriodPoint[];
  osBreakdown: AppRatioBreakdown[];
  channelBreakdown: AppRatioBreakdown[];
  pollStats: AppActivityPollStat[];
  hasClientActivityData: boolean;
}

const NON_APP_UA_RE = /\b(?:Mozilla\/5\.0|Chrome\/|Safari\/|Firefox\/|Edg\/|curl\/|wget\/|python-requests|go-http-client|headless|lighthouse|monitor|uptime|pingdom|checkly)\b|(?:bot|crawler|spider|slurp|facebookexternalhit|bingpreview)/i;

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** 按渠道推断平台（不读取/不存储 User-Agent） */
export function detectAppOs(channel: string): 'iOS' | 'Android' | 'Other' {
  if (channel === 'appstore' || channel === 'ipa') return 'iOS';
  if (channel === 'apk' || channel === 'googleplay') return 'Android';
  return 'Other';
}

/** 仅按通用客户端类别过滤浏览器点击与爬虫探测，不做任何个人指纹提取或持久化。 */
export function isAppFeedClient(headers: Headers): boolean {
  const fetchMode = (headers.get('sec-fetch-mode') ?? '').toLowerCase();
  const fetchDest = (headers.get('sec-fetch-dest') ?? '').toLowerCase();
  if (fetchMode === 'navigate' || fetchDest === 'document' || fetchDest === 'iframe') return false;
  const purpose = (headers.get('purpose') ?? headers.get('sec-purpose') ?? '').toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('preview')) return false;
  const ua = headers.get('user-agent') ?? '';
  if (ua && NON_APP_UA_RE.test(ua)) return false;
  return true;
}

/** 区分新版纯净发现请求（无客户端活动参数）与携带客户端活动/旧版参数的请求。 */
export function classifyAppFeedBucket(query: Record<string, string | undefined>): AppFeedBucket {
  if (
    query.activity_id ||
    query.activity_days ||
    query.nd !== undefined ||
    query.nw !== undefined ||
    query.nm !== undefined ||
    query.opens !== undefined ||
    query.backfill !== undefined
  ) {
    return 'legacy';
  }
  return 'clean';
}

export function deltaPct(curr: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 100);
}

export function summarizePlatformShare(
  rows: AppFeedDailyRow[],
  startDay: string,
  endDay: string,
  anchorChannel: string,
): PlatformShare {
  let iosHits = 0;
  let androidHits = 0;
  let otherHits = 0;
  let anchorHits = 0;
  for (const r of rows) {
    if (r.day < startDay || r.day > endDay || r.hits <= 0) continue;
    if (r.os === 'iOS') iosHits += r.hits;
    else if (r.os === 'Android') androidHits += r.hits;
    else otherHits += r.hits;
    if (r.channel === anchorChannel) anchorHits += r.hits;
  }
  const totalHits = iosHits + androidHits + otherHits;
  return {
    totalHits,
    iosHits,
    androidHits,
    otherHits,
    iosPct: totalHits > 0 ? round1((iosHits * 100) / totalHits) : null,
    androidPct: totalHits > 0 ? round1((androidHits * 100) / totalHits) : null,
    otherPct: totalHits > 0 ? round1((otherHits * 100) / totalHits) : null,
    androidToIosRatio: iosHits > 0 ? round2(androidHits / iosHits) : null,
    totalToAnchorMultiplier: anchorHits > 0 ? round2(totalHits / anchorHits) : null,
    anchorChannel,
    anchorHits,
  };
}

interface ChannelTotals {
  hits: number;
  os: string;
}

interface ReferenceWindow {
  days: Set<string>;
  channelTotals: Map<string, ChannelTotals>;
}

/**
 * 选取锚点标定参考日集：优先仅使用“已完成 UTC 自然日”（day < todayDay）中至少存在一次主锚点请求的日期；
 * 若部署首日尚未有完整历史日，则回退到含今日在内的有样本日期。
 */
function pickReferenceWindow(
  rows: AppFeedDailyRow[],
  startDay: string,
  todayDay: string,
  primaryChannel: string,
  secondaryChannel: string,
): ReferenceWindow {
  const inRange = rows.filter(r => r.day >= startDay && r.day <= todayDay && r.hits > 0);
  const completedAnchorDays = new Set<string>();
  const allAnchorDays = new Set<string>();
  const completedAnyDays = new Set<string>();
  const allAnyDays = new Set<string>();

  for (const r of inRange) {
    allAnyDays.add(r.day);
    if (r.day < todayDay) completedAnyDays.add(r.day);
    if (r.channel === primaryChannel || (secondaryChannel && r.channel === secondaryChannel)) {
      allAnchorDays.add(r.day);
      if (r.day < todayDay) completedAnchorDays.add(r.day);
    }
  }

  const chosen = completedAnchorDays.size > 0
    ? completedAnchorDays
    : allAnchorDays.size > 0
      ? allAnchorDays
      : completedAnyDays.size > 0
        ? completedAnyDays
        : allAnyDays;

  const channelTotals = new Map<string, ChannelTotals>();
  for (const r of inRange) {
    if (!chosen.has(r.day)) continue;
    const key = r.channel || 'unknown';
    const prev = channelTotals.get(key) ?? { hits: 0, os: r.os || 'Other' };
    prev.hits += r.hits;
    channelTotals.set(key, prev);
  }
  return { days: chosen, channelTotals };
}

function emptyCalibration(anchor: AppActivityAnchor | null): PeriodCalibration {
  return {
    mode: 'none',
    iosAnchorChannel: anchor?.iosChannel || 'appstore',
    androidAnchorChannel: anchor?.androidChannel || 'googleplay',
    fullIosAnchor: null,
    androidAnchor: null,
    refDays: 0,
    refDayKeys: [],
    lambdaIos: null,
    lambdaAndroid: null,
    appTotal: null,
    singleAnchorAppTotal: null,
    range: null,
    scopedTotal: null,
    scopedIos: null,
    scopedAndroid: null,
    scopedOther: null,
    missingAnchorHits: false,
  };
}

/**
 * 计算单个周期口径（DAU=1天、WAU=7天、MAU=30天）的请求强度 λ 与各平台/总活跃反推值。
 * 锚点标定始终基于该应用的全部渠道数据，再按 filter(os/channel) 计算当前视图范围内的估算值。
 */
export function computePeriodCalibration(opts: {
  allAppRows: AppFeedDailyRow[];
  startDay: string;
  todayDay: string;
  periodDays: number;
  anchor: AppActivityAnchor | null;
  iosReported: number;
  androidReported: number;
  osFilter?: string;
  channelFilter?: string;
}): PeriodCalibration {
  const { allAppRows, startDay, todayDay, periodDays, anchor, iosReported, androidReported, osFilter, channelFilter } = opts;
  const base = emptyCalibration(anchor);
  if (!anchor || (iosReported <= 0 && androidReported <= 0)) return base;

  const iosCh = anchor.iosChannel || 'appstore';
  const andCh = anchor.androidChannel || 'googleplay';
  const optInRatio = Math.min(100, Math.max(0.1, anchor.iosOptInPct || 100)) / 100;
  const fullIos = iosReported > 0 ? iosReported / optInRatio : null;
  const fullAndroid = androidReported > 0 ? androidReported : null;
  base.fullIosAnchor = fullIos !== null ? Math.round(fullIos) : null;
  base.androidAnchor = fullAndroid;

  const ref = pickReferenceWindow(
    allAppRows,
    startDay,
    todayDay,
    fullIos !== null ? iosCh : andCh,
    fullIos !== null && fullAndroid !== null ? andCh : '',
  );
  const nRef = ref.days.size;
  base.refDays = nRef;
  base.refDayKeys = [...ref.days];
  if (nRef === 0) {
    base.missingAnchorHits = true;
    return base;
  }

  const iosHits = ref.channelTotals.get(iosCh)?.hits ?? 0;
  const andHits = ref.channelTotals.get(andCh)?.hits ?? 0;
  const scale = periodDays / nRef;

  const hasIos = fullIos !== null && iosHits > 0;
  const hasAnd = fullAndroid !== null && andHits > 0;

  if (!hasIos && !hasAnd) {
    base.missingAnchorHits = true;
    return base;
  }

  const lambdaIos = hasIos ? (iosHits * scale) / fullIos! : null;
  const lambdaAndroid = hasAnd ? (andHits * scale) / fullAndroid! : null;
  const mode: CalibrationMode = hasIos && hasAnd ? 'dual' : hasIos ? 'ios' : 'android';

  const effIosLambda = lambdaIos ?? lambdaAndroid!;
  const effAndLambda = lambdaAndroid ?? lambdaIos!;

  let appTotalExact = 0;
  let singleTotalExact = 0;
  let scopedIosExact = 0;
  let scopedAndExact = 0;
  let scopedOtherExact = 0;

  for (const [ch, info] of ref.channelTotals.entries()) {
    const periodHits = info.hits * scale;
    const isAndroidBucket = ch !== iosCh && (ch === andCh || info.os === 'Android');
    const est = periodHits / (isAndroidBucket ? effAndLambda : effIosLambda);
    appTotalExact += est;
    if (hasIos) {
      singleTotalExact += periodHits / lambdaIos!;
    }
    const matchesOs = !osFilter || info.os === osFilter;
    const matchesCh = !channelFilter || ch === channelFilter;
    if (matchesOs && matchesCh) {
      if (info.os === 'iOS') scopedIosExact += est;
      else if (info.os === 'Android') scopedAndExact += est;
      else scopedOtherExact += est;
    }
  }

  const appTotal = Math.round(appTotalExact);
  const singleAnchorAppTotal = mode === 'dual' ? Math.round(singleTotalExact) : null;
  const range: [number, number] | null = singleAnchorAppTotal !== null
    ? [Math.min(appTotal, singleAnchorAppTotal), Math.max(appTotal, singleAnchorAppTotal)]
    : null;
  const scopedIos = Math.round(scopedIosExact);
  const scopedAndroid = Math.round(scopedAndExact);
  const scopedOther = Math.round(scopedOtherExact);

  return {
    mode,
    iosAnchorChannel: iosCh,
    androidAnchorChannel: andCh,
    fullIosAnchor: fullIos !== null ? Math.round(fullIos) : null,
    androidAnchor: fullAndroid,
    refDays: nRef,
    refDayKeys: [...ref.days],
    lambdaIos,
    lambdaAndroid,
    appTotal,
    singleAnchorAppTotal,
    range,
    scopedTotal: scopedIos + scopedAndroid + scopedOther,
    scopedIos,
    scopedAndroid,
    scopedOther,
    missingAnchorHits: false,
  };
}

/** 按校准系数将单日/单周期分平台请求数换算为估算活跃数 */
export function estimateFromHits(
  cal: PeriodCalibration,
  hits: { ios: number; android: number; other: number },
): { total: number; ios: number; android: number; other: number } | null {
  if (cal.mode === 'none') return null;
  const effIos = cal.lambdaIos ?? cal.lambdaAndroid;
  const effAnd = cal.lambdaAndroid ?? cal.lambdaIos;
  if (!effIos || !effAnd) return null;
  const ios = Math.round(hits.ios / effIos);
  const android = Math.round(hits.android / effAnd);
  const other = Math.round(hits.other / effIos);
  return { total: ios + android + other, ios, android, other };
}

/** 按校准系数估算单个渠道的活跃数 */
export function estimateChannelActive(
  cal: PeriodCalibration,
  channel: string,
  os: string,
  hits: number,
  periodDays: number,
): number | null {
  if (cal.mode === 'none' || cal.refDays <= 0) return null;
  const effIos = cal.lambdaIos ?? cal.lambdaAndroid;
  const effAnd = cal.lambdaAndroid ?? cal.lambdaIos;
  if (!effIos || !effAnd) return null;
  const isAndroidBucket = channel !== cal.iosAnchorChannel && (channel === cal.androidAnchorChannel || os === 'Android');
  const periodHits = hits * (periodDays / cal.refDays);
  return Math.round(periodHits / (isAndroidBucket ? effAnd : effIos));
}

/** 根据应用原始请求行构建完整的渠道比例与锚点估算报表对象（纯函数，便于单测）。 */
export function buildAppRatioReport(input: {
  allRows: AppFeedDailyRow[];
  days: number;
  startSec: number;
  startDay: string;
  prevStartDay: string;
  todayDay: string;
  yesterdayDay: string;
  rolling7Start: string;
  rolling30Start: string;
  wauAnchorStart: string;
  mauAnchorStart: string;
  weekKeys: string[];
  monthKeys: string[];
  bucket: AppBucketFilter;
  osFilter: string;
  channelFilter: string;
  anchor: AppActivityAnchor | null;
  pollStats: AppActivityPollStat[];
  hasClientActivityData?: boolean;
}): AppRatioReport {
  const {
    allRows, days, startSec, startDay, prevStartDay, todayDay, yesterdayDay,
    rolling7Start, rolling30Start, wauAnchorStart, mauAnchorStart, weekKeys, monthKeys,
    bucket, osFilter, channelFilter, anchor, pollStats, hasClientActivityData = false,
  } = input;

  const anchorChannel = anchor?.iosChannel || 'appstore';
  const matchesBucket = (r: AppFeedDailyRow) => bucket === 'all' || r.bucket === 'clean';
  const matchesScope = (r: AppFeedDailyRow) =>
    (!osFilter || r.os === osFilter) && (!channelFilter || (r.channel || 'unknown') === channelFilter);

  const activeAppRows = allRows.filter(matchesBucket);
  const scopedRows = activeAppRows.filter(matchesScope);
  const legacyWindowRows = allRows.filter(r => r.bucket === 'legacy' && r.day >= startDay && r.day <= todayDay && matchesScope(r));

  // Platform & anchor multiplier summaries (computed on full app active rows so proportions remain meaningful even when filtered)
  const windowShare = summarizePlatformShare(activeAppRows, startDay, todayDay, anchorChannel);
  const rolling7dShare = summarizePlatformShare(activeAppRows, rolling7Start, todayDay, anchorChannel);
  const rolling30dShare = summarizePlatformShare(activeAppRows, rolling30Start, todayDay, anchorChannel);

  // 1. Calibration computed on full app rows (unfiltered by os/channel so anchor hits remain intact)
  const dauCalibration = computePeriodCalibration({
    allAppRows: activeAppRows,
    startDay,
    todayDay,
    periodDays: 1,
    anchor,
    iosReported: anchor?.iosDau ?? 0,
    androidReported: anchor?.androidDau ?? 0,
    osFilter,
    channelFilter,
  });
  const wauCalibration = computePeriodCalibration({
    allAppRows: activeAppRows,
    startDay: wauAnchorStart,
    todayDay,
    periodDays: 7,
    anchor,
    iosReported: anchor?.iosWau ?? 0,
    androidReported: anchor?.androidWau ?? 0,
    osFilter,
    channelFilter,
  });
  const mauCalibration = computePeriodCalibration({
    allAppRows: activeAppRows,
    startDay: mauAnchorStart,
    todayDay,
    periodDays: 30,
    anchor,
    iosReported: anchor?.iosMau ?? 0,
    androidReported: anchor?.androidMau ?? 0,
    osFilter,
    channelFilter,
  });

  // 2. Daily series in selected window
  const byDay = new Map<string, AppRatioDay>();
  for (let i = 0; i < days; i++) {
    const day = new Date((startSec + i * 86400) * 1000).toISOString().slice(0, 10);
    byDay.set(day, {
      day,
      iosHits: 0,
      androidHits: 0,
      otherHits: 0,
      totalHits: 0,
      legacyHits: 0,
      anchorHits: 0,
      iosPct: null,
      androidPct: null,
      totalToAnchorMultiplier: null,
      iosEstDau: null,
      androidEstDau: null,
      otherEstDau: null,
      estDau: null,
      isToday: day === todayDay,
    });
  }

  let legacyHits = 0;
  for (const r of legacyWindowRows) {
    legacyHits += r.hits;
    const p = byDay.get(r.day);
    if (p) p.legacyHits += r.hits;
  }

  const byOs = new Map<string, { hits: number; refDauHits: number; refWauHits: number; refMauHits: number }>();
  const byChannel = new Map<string, { os: string; hits: number; refDauHits: number; refWauHits: number; refMauHits: number }>();
  const refDauDays = new Set(dauCalibration.refDayKeys);
  const refWauDays = new Set(wauCalibration.refDayKeys);
  const refMauDays = new Set(mauCalibration.refDayKeys);

  let totalHits = 0;
  let rolling7dHits = 0;
  let rolling30dHits = 0;
  const prevDaysHits = new Map<string, { ios: number; android: number; other: number; total: number }>();

  const weekMap = new Map<string, AppRatioPeriodPoint>();
  const weekCompHits = new Map<string, { ios: number; android: number; other: number }>();
  const weekAppCompDays = new Map<string, Set<string>>();
  const weekAppAllDays = new Map<string, Set<string>>();
  const thisWeekKey = weekKeys[weekKeys.length - 1];
  for (const wk of weekKeys) {
    weekMap.set(wk, {
      period: wk, hits: 0, iosHits: 0, androidHits: 0, otherHits: 0, anchorHits: 0,
      iosPct: null, androidPct: null, totalToAnchorMultiplier: null,
      estActive: null, iosEstActive: null, androidEstActive: null, isCurrent: wk === thisWeekKey,
    });
    weekCompHits.set(wk, { ios: 0, android: 0, other: 0 });
    weekAppCompDays.set(wk, new Set());
    weekAppAllDays.set(wk, new Set());
  }

  const monthMap = new Map<string, AppRatioPeriodPoint>();
  const monthCompHits = new Map<string, { ios: number; android: number; other: number }>();
  const monthAppCompDays = new Map<string, Set<string>>();
  const monthAppAllDays = new Map<string, Set<string>>();
  const thisMonthKey = monthKeys[monthKeys.length - 1];
  for (const mo of monthKeys) {
    monthMap.set(mo, {
      period: mo, hits: 0, iosHits: 0, androidHits: 0, otherHits: 0, anchorHits: 0,
      iosPct: null, androidPct: null, totalToAnchorMultiplier: null,
      estActive: null, iosEstActive: null, androidEstActive: null, isCurrent: mo === thisMonthKey,
    });
    monthCompHits.set(mo, { ios: 0, android: 0, other: 0 });
    monthAppCompDays.set(mo, new Set());
    monthAppAllDays.set(mo, new Set());
  }

  // Track unfiltered anchor hits & observed app days per day/week/month so multipliers and period scaling stay accurate when filtered
  for (const r of activeAppRows) {
    if (r.hits <= 0 || r.day > todayDay) continue;
    const wkKey = isoWeekKey(r.day);
    if (weekMap.has(wkKey)) {
      weekAppAllDays.get(wkKey)!.add(r.day);
      if (r.day < todayDay) weekAppCompDays.get(wkKey)!.add(r.day);
    }
    const moKey = r.day.slice(0, 7);
    if (monthMap.has(moKey)) {
      monthAppAllDays.get(moKey)!.add(r.day);
      if (r.day < todayDay) monthAppCompDays.get(moKey)!.add(r.day);
    }
    if (r.channel !== anchorChannel) continue;
    const p = byDay.get(r.day);
    if (p) p.anchorHits += r.hits;
    const wk = weekMap.get(wkKey);
    if (wk) wk.anchorHits += r.hits;
    const mo = monthMap.get(moKey);
    if (mo) mo.anchorHits += r.hits;
  }

  for (const r of scopedRows) {
    const osKey = r.os || 'Other';
    const chKey = r.channel || 'unknown';

    if (r.day >= rolling7Start && r.day <= todayDay) rolling7dHits += r.hits;
    if (r.day >= rolling30Start && r.day <= todayDay) rolling30dHits += r.hits;

    if (r.day >= startDay && r.day <= todayDay) {
      totalHits += r.hits;
      const point = byDay.get(r.day);
      if (point) {
        point.totalHits += r.hits;
        if (osKey === 'iOS') point.iosHits += r.hits;
        else if (osKey === 'Android') point.androidHits += r.hits;
        else point.otherHits += r.hits;
      }
      const osEntry = byOs.get(osKey) ?? { hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      osEntry.hits += r.hits;
      if (refDauDays.has(r.day)) osEntry.refDauHits += r.hits;
      byOs.set(osKey, osEntry);

      const chEntry = byChannel.get(chKey) ?? { os: osKey, hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      chEntry.hits += r.hits;
      if (refDauDays.has(r.day)) chEntry.refDauHits += r.hits;
      byChannel.set(chKey, chEntry);
    } else if (r.day >= prevStartDay && r.day < startDay) {
      const prev = prevDaysHits.get(r.day) ?? { ios: 0, android: 0, other: 0, total: 0 };
      prev.total += r.hits;
      if (osKey === 'iOS') prev.ios += r.hits;
      else if (osKey === 'Android') prev.android += r.hits;
      else prev.other += r.hits;
      prevDaysHits.set(r.day, prev);
    }

    if (refWauDays.has(r.day)) {
      const osEntry = byOs.get(osKey) ?? { hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      osEntry.refWauHits += r.hits;
      byOs.set(osKey, osEntry);
      const chEntry = byChannel.get(chKey) ?? { os: osKey, hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      chEntry.refWauHits += r.hits;
      byChannel.set(chKey, chEntry);
    }
    if (refMauDays.has(r.day)) {
      const osEntry = byOs.get(osKey) ?? { hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      osEntry.refMauHits += r.hits;
      byOs.set(osKey, osEntry);
      const chEntry = byChannel.get(chKey) ?? { os: osKey, hits: 0, refDauHits: 0, refWauHits: 0, refMauHits: 0 };
      chEntry.refMauHits += r.hits;
      byChannel.set(chKey, chEntry);
    }

    const wkKey = isoWeekKey(r.day);
    const wk = weekMap.get(wkKey);
    if (wk && r.day <= todayDay) {
      wk.hits += r.hits;
      if (osKey === 'iOS') wk.iosHits += r.hits;
      else if (osKey === 'Android') wk.androidHits += r.hits;
      else wk.otherHits += r.hits;
      if (r.day < todayDay) {
        const comp = weekCompHits.get(wkKey)!;
        if (osKey === 'iOS') comp.ios += r.hits;
        else if (osKey === 'Android') comp.android += r.hits;
        else comp.other += r.hits;
      }
    }

    const moKey = r.day.slice(0, 7);
    const mo = monthMap.get(moKey);
    if (mo && r.day <= todayDay) {
      mo.hits += r.hits;
      if (osKey === 'iOS') mo.iosHits += r.hits;
      else if (osKey === 'Android') mo.androidHits += r.hits;
      else mo.otherHits += r.hits;
      if (r.day < todayDay) {
        const comp = monthCompHits.get(moKey)!;
        if (osKey === 'iOS') comp.ios += r.hits;
        else if (osKey === 'Android') comp.android += r.hits;
        else comp.other += r.hits;
      }
    }
  }

  // Apply percentages, multipliers & calibration to series
  const series = [...byDay.values()];
  let activeDays = 0;
  let completedActiveDays = 0;
  let completedTotalHits = 0;
  for (const p of series) {
    if (p.totalHits > 0) {
      activeDays++;
      if (!p.isToday) {
        completedActiveDays++;
        completedTotalHits += p.totalHits;
      }
      p.iosPct = round1((p.iosHits * 100) / p.totalHits);
      p.androidPct = round1((p.androidHits * 100) / p.totalHits);
    }
    if (p.anchorHits > 0) {
      p.totalToAnchorMultiplier = round2(p.totalHits / p.anchorHits);
    }
    const est = estimateFromHits(dauCalibration, { ios: p.iosHits, android: p.androidHits, other: p.otherHits });
    if (est) {
      p.estDau = est.total;
      p.iosEstDau = est.ios;
      p.androidEstDau = est.android;
      p.otherEstDau = est.other;
    }
  }

  for (const wk of weekMap.values()) {
    if (wk.hits > 0) {
      wk.iosPct = round1((wk.iosHits * 100) / wk.hits);
      wk.androidPct = round1((wk.androidHits * 100) / wk.hits);
    }
    if (wk.anchorHits > 0) wk.totalToAnchorMultiplier = round2(wk.hits / wk.anchorHits);
    const compDays = weekAppCompDays.get(wk.period)!.size;
    const allDays = weekAppAllDays.get(wk.period)!.size;
    const basis = compDays > 0
      ? { src: weekCompHits.get(wk.period)!, scale: 7 / compDays }
      : allDays > 0
        ? { src: { ios: wk.iosHits, android: wk.androidHits, other: wk.otherHits }, scale: 7 / allDays }
        : { src: { ios: 0, android: 0, other: 0 }, scale: 0 };
    const est = estimateFromHits(wauCalibration, {
      ios: basis.src.ios * basis.scale,
      android: basis.src.android * basis.scale,
      other: basis.src.other * basis.scale,
    });
    if (est) {
      wk.estActive = est.total;
      wk.iosEstActive = est.ios;
      wk.androidEstActive = est.android;
    }
  }
  for (const mo of monthMap.values()) {
    if (mo.hits > 0) {
      mo.iosPct = round1((mo.iosHits * 100) / mo.hits);
      mo.androidPct = round1((mo.androidHits * 100) / mo.hits);
    }
    if (mo.anchorHits > 0) mo.totalToAnchorMultiplier = round2(mo.hits / mo.anchorHits);
    const compDays = monthAppCompDays.get(mo.period)!.size;
    const allDays = monthAppAllDays.get(mo.period)!.size;
    const basis = compDays > 0
      ? { src: monthCompHits.get(mo.period)!, scale: 30 / compDays }
      : allDays > 0
        ? { src: { ios: mo.iosHits, android: mo.androidHits, other: mo.otherHits }, scale: 30 / allDays }
        : { src: { ios: 0, android: 0, other: 0 }, scale: 0 };
    const est = estimateFromHits(mauCalibration, {
      ios: basis.src.ios * basis.scale,
      android: basis.src.android * basis.scale,
      other: basis.src.other * basis.scale,
    });
    if (est) {
      mo.estActive = est.total;
      mo.iosEstActive = est.ios;
      mo.androidEstActive = est.android;
    }
  }

  const avgDailyHits = completedActiveDays > 0
    ? Math.round(completedTotalHits / completedActiveDays)
    : activeDays > 0
      ? Math.round(totalHits / activeDays)
      : 0;
  let prevTotalHits = 0;
  let prevEstDauSum = 0;
  for (const d of prevDaysHits.values()) {
    prevTotalHits += d.total;
    const est = estimateFromHits(dauCalibration, d);
    if (est) prevEstDauSum += est.total;
  }
  const prevActiveDays = prevDaysHits.size;
  const prevAvgDailyHits = prevActiveDays > 0 ? Math.round(prevTotalHits / prevActiveDays) : 0;
  const prevEstDau = prevActiveDays > 0 && dauCalibration.mode !== 'none'
    ? Math.round(prevEstDauSum / prevActiveDays)
    : null;
  const dauDeltaPct = dauCalibration.scopedTotal !== null && prevEstDau !== null
    ? deltaPct(dauCalibration.scopedTotal, prevEstDau)
    : null;

  const today = byDay.get(todayDay);
  const yesterday = byDay.get(yesterdayDay);

  const stickinessPct = dauCalibration.scopedTotal !== null && mauCalibration.scopedTotal !== null && mauCalibration.scopedTotal > 0
    ? Math.min(100, Math.round((dauCalibration.scopedTotal / mauCalibration.scopedTotal) * 100))
    : null;

  const windowAnchorHits = windowShare.anchorHits;

  const osBreakdown: AppRatioBreakdown[] = [...byOs.entries()]
    .filter(([, v]) => v.hits > 0 || v.refWauHits > 0 || v.refMauHits > 0)
    .map(([key, v]) => ({
      key,
      hits: v.hits,
      sharePct: totalHits > 0 ? round1((v.hits * 100) / totalHits) : 0,
      multiplierVsAnchor: windowAnchorHits > 0 ? round2(v.hits / windowAnchorHits) : null,
      estDau: estimateChannelActive(dauCalibration, '', key, v.refDauHits, 1),
      estWau: estimateChannelActive(wauCalibration, '', key, v.refWauHits, 7),
      estMau: estimateChannelActive(mauCalibration, '', key, v.refMauHits, 30),
    }))
    .sort((a, b) => b.hits - a.hits);

  const channelBreakdown: AppRatioBreakdown[] = [...byChannel.entries()]
    .filter(([, v]) => v.hits > 0 || v.refWauHits > 0 || v.refMauHits > 0)
    .map(([key, v]) => {
      let isAnchor: 'ios' | 'android' | undefined;
      if (anchor) {
        if (key === anchor.iosChannel && (anchor.iosDau > 0 || anchor.iosWau > 0 || anchor.iosMau > 0)) {
          isAnchor = 'ios';
        } else if (key === anchor.androidChannel && (anchor.androidDau > 0 || anchor.androidWau > 0 || anchor.androidMau > 0)) {
          isAnchor = 'android';
        }
      }
      return {
        key,
        os: v.os,
        hits: v.hits,
        sharePct: totalHits > 0 ? round1((v.hits * 100) / totalHits) : 0,
        multiplierVsAnchor: windowAnchorHits > 0 ? round2(v.hits / windowAnchorHits) : null,
        estDau: estimateChannelActive(dauCalibration, key, v.os, v.refDauHits, 1),
        estWau: estimateChannelActive(wauCalibration, key, v.os, v.refWauHits, 7),
        estMau: estimateChannelActive(mauCalibration, key, v.os, v.refMauHits, 30),
        isAnchor,
      };
    })
    .sort((a, b) => b.hits - a.hits);

  return {
    bucket,
    anchorChannel,
    windowShare,
    rolling7dShare,
    rolling30dShare,
    days: series,
    todayDay,
    todayHits: today?.totalHits ?? 0,
    yesterdayHits: yesterday?.totalHits ?? 0,
    todayIosHits: today?.iosHits ?? 0,
    todayAndroidHits: today?.androidHits ?? 0,
    totalHits,
    legacyHits,
    avgDailyHits,
    prevAvgDailyHits,
    hitsDeltaPct: deltaPct(avgDailyHits, prevAvgDailyHits),
    rolling7dHits,
    rolling30dHits,
    thisWeekKey,
    thisMonthKey,
    anchor,
    dauCalibration,
    wauCalibration,
    mauCalibration,
    prevEstDau,
    dauDeltaPct,
    stickinessPct,
    weeklySeries: [...weekMap.values()],
    monthlySeries: [...monthMap.values()],
    osBreakdown,
    channelBreakdown,
    pollStats,
    hasClientActivityData,
  };
}
