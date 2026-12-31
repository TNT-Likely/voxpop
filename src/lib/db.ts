import type {
  AnswerInput, AppSource, Env, OptionRow, PollInput, PollRow, QuestionRow, RespondDims,
} from '../types';
import {
  APP_ACTIVITY_BACKFILL_DAYS, genId, hmacHex, isMetricKey, isMetricValue, isoWeekKey, nowSec,
  recentIsoWeeks, recentUtcMonths, utcDayStartSec,
} from './util';
import {
  buildAppRatioReport, computePeriodCalibration, deltaPct, estimateFromHits,
  type AppActivityAnchor, type AppActivityPollStat, type AppBucketFilter,
  type AppFeedBucket, type AppFeedDailyRow, type AppMetricsMode, type AppRatioReport,
} from './app-metrics';
export type { AppActivityAnchor, AppBucketFilter, AppFeedBucket, AppMetricsMode, AppRatioReport } from './app-metrics';
import { responseWhere, resultDateBounds, resultDimensionWhere, usesArchivedPageviews, type ResultFilters } from './result-filters';

export async function getPoll(db: D1Database, id: string): Promise<PollRow | null> {
  const row = await db.prepare('SELECT * FROM polls WHERE id = ?').bind(id).first<PollRow>();
  return row ?? null;
}

/** 状态为 open 且未到截止时间且已收录的问卷（首页列表用） */
export async function listOpenPolls(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM responses r WHERE r.poll_id = p.id) AS response_count,
        (SELECT COUNT(*) FROM questions q WHERE q.poll_id = p.id) AS question_count
     FROM polls p
     WHERE p.status = 'open' AND p.visibility = 'listed' AND (p.close_at IS NULL OR p.close_at > ?)
     ORDER BY p.created_at DESC LIMIT 50`
  ).bind(nowSec()).all<PollRow & { response_count: number; question_count: number }>();
  return results;
}

export interface PollFilters { search: string; status: string; visibility: string; app: string; channel: string; page: number }
export async function adminListPolls(db: D1Database, f: PollFilters) {
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (f.search) {
    clauses.push("(instr(lower(p.title),lower(?)) OR instr(lower(p.title_en),lower(?)) OR p.id=?)");
    args.push(f.search, f.search, f.search);
  }
  if (f.status === 'open' || f.status === 'expired') {
    clauses.push("p.status='open'", f.status === 'open' ? '(p.close_at IS NULL OR p.close_at>?)' : 'p.close_at<=?');
    args.push(nowSec());
  } else if (f.status === 'closed') clauses.push("p.status='closed'");
  if (['listed','unlisted'].includes(f.visibility)) { clauses.push('p.visibility=?'); args.push(f.visibility); }
  for (const [column, value] of [['apps', f.app], ['channels', f.channel]]) {
    if (value) { clauses.push(`instr(','||p.${column}||',', ','||?||',')>0`); args.push(value); }
  }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const count = await db.prepare('SELECT COUNT(*) AS n FROM polls p' + where).bind(...args).first<number>('n') ?? 0;
  const pageSize = 15;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const page = Math.min(f.page, pages);
  const { results } = await db.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM responses r WHERE r.poll_id = p.id) AS response_count
     FROM polls p ${where} ORDER BY p.created_at DESC, p.id LIMIT ? OFFSET ?`
  ).bind(...args, pageSize, (page - 1) * pageSize).all<PollRow & { response_count: number }>();
  return { polls: results, count, page, pages };
}

export async function getQuestions(db: D1Database, pollId: string): Promise<QuestionRow[]> {
  const { results } = await db.prepare(
    'SELECT * FROM questions WHERE poll_id = ? ORDER BY sort, id'
  ).bind(pollId).all();
  return (results ?? []) as unknown as QuestionRow[];
}

export async function getOptionsByQuestionIds(
  db: D1Database, questionIds: string[]
): Promise<Map<string, OptionRow[]>> {
  const map = new Map<string, OptionRow[]>();
  if (questionIds.length === 0) return map;
  const placeholders = questionIds.map(() => '?').join(',');
  const { results } = await db.prepare(
    `SELECT * FROM options WHERE question_id IN (${placeholders}) ORDER BY sort, id`
  ).bind(...questionIds).all();
  for (const row of (results ?? []) as unknown as OptionRow[]) {
    const list = map.get(row.question_id) ?? [];
    list.push(row);
    map.set(row.question_id, list);
  }
  return map;
}

export async function hasResponded(db: D1Database, pollId: string, voterHash: string): Promise<boolean> {
  return (await getReceipt(db, pollId, voterHash)) !== null;
}

export async function getReceipt(db: D1Database, pollId: string, voterHash: string): Promise<string | null> {
  return db.prepare(
    'SELECT id FROM responses WHERE poll_id = ? AND voter_hash = ? LIMIT 1'
  ).bind(pollId, voterHash).first<string>('id');
}

/** 创建问卷：poll + questions + options 一个事务写入，返回问卷 ID */
export async function createPoll(db: D1Database, input: PollInput, pollId = genId(), ownerBrowserHash = ''): Promise<string> {
  const ts = nowSec();
  const stmts: D1PreparedStatement[] = [];
  stmts.push(db.prepare(
    `INSERT INTO polls (id, title, title_en, description, description_en, dedup_mode, result_policy, status,
       close_at, extra_keys, accent, visibility, creator_hash, channels, apps, created_at, owner_browser_hash, owner_link_nonce)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(pollId, input.title, input.titleEn, input.description, input.descriptionEn, input.dedupMode,
    input.resultPolicy, input.closeAt, input.extraKeys, input.accent, input.visibility, input.creatorHash,
    input.channels, input.apps, ts, ownerBrowserHash, ownerBrowserHash ? crypto.randomUUID() : ''));

  let sort = 0;
  for (const q of input.questions) {
    const qid = genId(12);
    stmts.push(db.prepare(
      'INSERT INTO questions (id, poll_id, type, title, title_en, required, max_choices, max_len, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(qid, pollId, q.type, q.title, q.titleEn, q.required ? 1 : 0, q.maxChoices, q.maxLen, sort++));
    if (q.type === 'text') continue;
    const stack: { id: string; depth: number }[] = [];
    for (let i = 0; i < q.parsedOptions.length; i++) {
      const { label, depth } = q.parsedOptions[i];
      if (depth > 2) throw new Error('级联选项最深 3 层');
      if (q.type !== 'cascade' && depth > 0) throw new Error('只有级联题支持缩进子选项');
      const oid = genId(12);
      while (stack.length > 0 && stack[stack.length - 1].depth >= depth) stack.pop();
      const parentId = stack.length > 0 ? stack[stack.length - 1].id : null;
      stmts.push(db.prepare(
        'INSERT INTO options (id, question_id, parent_id, label, label_en, sort) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(oid, qid, parentId, label, q.parsedOptionsEn[i] ?? '', i));
      stack.push({ id: oid, depth });
    }
  }
  await db.batch(stmts);
  return pollId;
}

export async function setPollStatus(db: D1Database, id: string, status: 'open' | 'closed'): Promise<void> {
  await db.prepare(
    'UPDATE polls SET status = ?, closed_at = ? WHERE id = ?'
  ).bind(status, status === 'closed' ? nowSec() : null, id).run();
}

export async function setPollVisibility(db: D1Database, id: string, visibility: 'listed' | 'unlisted'): Promise<void> {
  await db.prepare('UPDATE polls SET visibility = ? WHERE id = ?').bind(visibility, id).run();
}

/* ---------- 标签注册表（应用 / 渠道的 slug + 显示名，后台维护） ---------- */

export interface RegistryEntry { slug: string; name: string }

export async function listRegistry(db: D1Database, kind: 'app' | 'channel'): Promise<RegistryEntry[]> {
  const { results } = await db.prepare(
    'SELECT slug, name FROM registry WHERE kind = ? ORDER BY created_at, slug'
  ).bind(kind).all();
  return (results ?? []) as unknown as RegistryEntry[];
}

export async function addRegistry(db: D1Database, kind: 'app' | 'channel', slug: string, name: string): Promise<void> {
  await db.prepare(
    'INSERT OR REPLACE INTO registry (kind, slug, name, created_at) VALUES (?, ?, ?, ?)'
  ).bind(kind, slug, name, nowSec()).run();
}

export async function deleteRegistry(db: D1Database, kind: 'app' | 'channel', slug: string): Promise<void> {
  const column = kind === 'app' ? 'apps' : 'channels';
  const result = await db.prepare(`DELETE FROM registry WHERE kind=? AND slug=? AND NOT EXISTS
    (SELECT 1 FROM polls WHERE instr(','||${column}||',',','||?||',')>0)`).bind(kind,slug,slug).run();
  if (!result.meta.changes && await db.prepare('SELECT 1 FROM registry WHERE kind=? AND slug=?').bind(kind, slug).first()) {
    throw new Error('tag_in_use');
  }
}

/** 自助建票限流：某创建者指纹当天已创建的问卷数 */
export async function countRecentByCreator(db: D1Database, creatorHash: string): Promise<number> {
  const dayStart = utcDayStartSec(0);
  const row = await db.prepare(
    'SELECT COUNT(*) AS n FROM polls WHERE creator_hash = ? AND created_at >= ?'
  ).bind(creatorHash, dayStart).first<{ n: number }>();
  return row?.n ?? 0;
}

export interface DashboardStats { totalResponses: number; todayResponses: number; activePolls: number; totalPolls: number }

/** 后台总览数字卡 */
export async function dashboardStats(db: D1Database): Promise<DashboardStats> {
  const today = utcDayStartSec(0);
  const [total, todayRows, active, all] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM responses').first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM responses WHERE created_at >= ?').bind(today).first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM polls WHERE status = 'open' AND (close_at IS NULL OR close_at > ?)").bind(nowSec()).first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM polls').first<{ n: number }>(),
  ]);
  return {
    totalResponses: total?.n ?? 0,
    todayResponses: todayRows?.n ?? 0,
    activePolls: active?.n ?? 0,
    totalPolls: all?.n ?? 0,
  };
}

export interface AppFeedPoll {
  id: string;
  title: string;
  description: string;
  title_en: string;
  description_en: string;
  close_at: number | null;
  accent: string;
  targeted: number;
}

/**
 * App 发现接口的数据查询：状态 open、未到截止；
 * 应用与渠道双维匹配（空标签 = 通配）；已收录问卷始终可见，
 * 未收录问卷必须显式定向了应用或渠道（App 专属问卷）。
 * 渠道定向问卷优先排在通用问卷之前，避免重要渠道调研被淹没。
 */
export async function listForAppFeed(db: D1Database, app: string, channel: string, limit = 10, offset = 0): Promise<AppFeedPoll[]> {
  const { results } = await db.prepare(
    `SELECT p.id, p.title, p.title_en, p.description, p.description_en, p.close_at, p.accent,
            CASE WHEN p.channels != '' THEN 1 ELSE 0 END AS targeted
     FROM polls p
     WHERE p.status = 'open'
       AND (p.close_at IS NULL OR p.close_at > ?)
       AND (p.apps = '' OR instr(',' || p.apps || ',', ',' || ? || ',') > 0)
       AND (p.channels = '' OR instr(',' || p.channels || ',', ',' || ? || ',') > 0)
       AND (p.visibility = 'listed' OR p.channels != '' OR p.apps != '')
     ORDER BY targeted DESC, p.created_at DESC LIMIT ? OFFSET ?`
  ).bind(nowSec(), app, channel, limit, offset).all();
  return (results ?? []) as unknown as AppFeedPoll[];
}

export interface AppActivityCounts {
  day: string;
  opens: number;
  newDay: number;
  newWeek: number;
  newMonth: number;
}

interface AppActivityBatch {
  id: string;
  days: AppActivityCounts[];
  app: string;
  channel: string;
  os: string;
}

/**
 * 客户端匿名批次计数模式：确认回执与日/周/月汇总写入同一个 D1 事务。
 * 相同批次重试时幂等返回已有确认，不重复累加。
 */
export async function recordAppActivity(
  db: D1Database,
  batch: AppActivityBatch
): Promise<'inserted' | 'duplicate' | false> {
  const { id, days, app, channel, os } = batch;
  const todayStart = utcDayStartSec();
  const today = new Date(todayStart * 1000).toISOString().slice(0, 10);
  const cutoff = new Date((todayStart - APP_ACTIVITY_BACKFILL_DAYS * 86400) * 1000).toISOString().slice(0, 10);
  const latestDay = days[days.length - 1].day;
  if (latestDay > today || latestDay < cutoff) return false;

  const registered = await db.prepare(
    `SELECT 1 FROM registry WHERE kind = 'app' AND slug = ?
     AND (? = '' OR EXISTS (SELECT 1 FROM registry WHERE kind = 'channel' AND slug = ?))`
  ).bind(app, channel, channel).first();
  if (!registered) return false;

  const fingerprint = await hmacHex(id, JSON.stringify([app, channel, os, days]));
  const statements = [
    db.prepare('INSERT INTO app_activity_receipts (day, batch_id, fingerprint) VALUES (?, ?, ?)')
      .bind(latestDay, id, fingerprint),
  ];
  const daily = db.prepare(
    `INSERT INTO app_metrics_daily (day, app, channel, os, requests, est_dau, opens)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day, app, channel, os)
     DO UPDATE SET requests = requests + excluded.requests,
                   est_dau = est_dau + excluded.est_dau, opens = opens + excluded.opens`
  );
  const period = db.prepare(
    `INSERT INTO app_metrics_period (granularity, period, app, channel, os, active, opens, requests)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(granularity, period, app, channel, os)
     DO UPDATE SET active = active + excluded.active, opens = opens + excluded.opens,
                   requests = requests + excluded.requests`
  );

  // A retry can cross the daily cutoff. Keep period activity if a newer day in that period still qualifies.
  const expiredWeeks = new Set<string>();
  const expiredMonths = new Set<string>();
  for (const item of days) {
    const week = isoWeekKey(item.day);
    const month = item.day.slice(0, 7);
    if (item.day < cutoff) {
      if (item.newWeek) expiredWeeks.add(week);
      if (item.newMonth) expiredMonths.add(month);
      continue;
    }
    const requests = Number(item.day === latestDay);
    const weekActive = Number(expiredWeeks.delete(week) || item.newWeek);
    const monthActive = Number(expiredMonths.delete(month) || item.newMonth);
    statements.push(
      daily.bind(item.day, app, channel, os, requests, item.newDay, item.opens),
      period.bind('week', week, app, channel, os, weekActive, item.opens, requests),
      period.bind('month', month, app, channel, os, monthActive, item.opens, requests),
    );
  }
  try {
    await db.batch(statements);
    return 'inserted';
  } catch (error) {
    const saved = await db.prepare('SELECT fingerprint FROM app_activity_receipts WHERE day = ? AND batch_id = ?')
      .bind(latestDay, id).first<string>('fingerprint');
    if (saved === null) throw error;
    return saved === fingerprint ? 'duplicate' : false;
  }
}

export interface AppFeedRequestEntry {
  day: string;
  app: string;
  channel: string;
  os: string;
  bucket: AppFeedBucket;
}

/**
 * 零指纹聚合计数模式：仅按 (day, app, channel, os, bucket) 累加一次发现请求次数。
 * 单条 SQL 内通过 registry 校验已注册应用与渠道，不落库任何 IP、UA 或设备标识。
 */
export async function recordAppFeedRequest(db: D1Database, entry: AppFeedRequestEntry): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO app_feed_requests_daily (day, app, channel, os, bucket, hits)
     SELECT ?1, ?2, ?3, ?4, ?5, 1
     WHERE EXISTS (SELECT 1 FROM registry WHERE kind = 'app' AND slug = ?2)
       AND (?3 = '' OR EXISTS (SELECT 1 FROM registry WHERE kind = 'channel' AND slug = ?3))
     ON CONFLICT(day, app, channel, os, bucket)
     DO UPDATE SET hits = hits + 1`
  ).bind(entry.day, entry.app, entry.channel, entry.os, entry.bucket).run();
  return (result.meta.changes ?? 0) > 0;
}

interface AnchorRow {
  app: string;
  ios_channel: string;
  android_channel: string;
  ios_opt_in_pct: number;
  ios_dau: number;
  ios_wau: number;
  ios_mau: number;
  android_dau: number;
  android_wau: number;
  android_mau: number;
  note: string;
  updated_at: number;
}

function toAnchor(row: AnchorRow | null): AppActivityAnchor | null {
  if (!row) return null;
  return {
    app: row.app,
    iosChannel: row.ios_channel || 'appstore',
    androidChannel: row.android_channel || 'googleplay',
    iosOptInPct: Number(row.ios_opt_in_pct || 100),
    iosDau: Number(row.ios_dau || 0),
    iosWau: Number(row.ios_wau || 0),
    iosMau: Number(row.ios_mau || 0),
    androidDau: Number(row.android_dau || 0),
    androidWau: Number(row.android_wau || 0),
    androidMau: Number(row.android_mau || 0),
    note: row.note || '',
    updatedAt: Number(row.updated_at || 0),
  };
}

export async function getAppActivityAnchor(db: D1Database, app: string): Promise<AppActivityAnchor | null> {
  if (!app) return null;
  const row = await db.prepare('SELECT * FROM app_activity_anchors WHERE app = ?').bind(app).first<AnchorRow>();
  return toAnchor(row ?? null);
}

export async function saveAppActivityAnchor(
  db: D1Database,
  input: Omit<AppActivityAnchor, 'updatedAt'>
): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO app_activity_anchors (
       app, ios_channel, android_channel, ios_opt_in_pct,
       ios_dau, ios_wau, ios_mau, android_dau, android_wau, android_mau, note, updated_at
     )
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
     WHERE EXISTS (SELECT 1 FROM registry WHERE kind = 'app' AND slug = ?1)
     ON CONFLICT(app) DO UPDATE SET
       ios_channel = excluded.ios_channel,
       android_channel = excluded.android_channel,
       ios_opt_in_pct = excluded.ios_opt_in_pct,
       ios_dau = excluded.ios_dau,
       ios_wau = excluded.ios_wau,
       ios_mau = excluded.ios_mau,
       android_dau = excluded.android_dau,
       android_wau = excluded.android_wau,
       android_mau = excluded.android_mau,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).bind(
    input.app, input.iosChannel, input.androidChannel, input.iosOptInPct,
    input.iosDau, input.iosWau, input.iosMau, input.androidDau, input.androidWau, input.androidMau,
    input.note, nowSec(),
  ).run();
  return (result.meta.changes ?? 0) > 0;
}

export async function deleteAppActivityAnchor(db: D1Database, app: string): Promise<void> {
  if (!app) return;
  await db.prepare('DELETE FROM app_activity_anchors WHERE app = ?').bind(app).run();
}

export interface AppActivityQuery {
  app?: string;
  channel?: string;
  os?: string;
  days?: number;
  bucket?: AppBucketFilter;
  locale?: string;
}

function normalizeDays(raw?: number): 7 | 14 | 30 | 90 {
  if (raw === 90) return 90;
  if (raw === 30) return 30;
  if (raw === 14) return 14;
  return 7;
}

/** 渠道纯请求占比与商店锚点活跃反推报告（比例优先 + DAU / WAU / MAU 估算 / 问卷转化） */
export async function getAppRatioReport(
  db: D1Database,
  opts: AppActivityQuery = {}
): Promise<AppRatioReport> {
  const days = normalizeDays(opts.days);
  const app = opts.app || '';
  const channel = opts.channel || '';
  const os = opts.os && ['iOS', 'Android', 'Other'].includes(opts.os) ? opts.os : '';
  const bucket: AppBucketFilter = opts.bucket === 'all' ? 'all' : 'clean';
  const locale = opts.locale || 'zh';

  const startSec = utcDayStartSec(-(days - 1));
  const prevStartSec = utcDayStartSec(-(days * 2 - 1));
  const startDay = new Date(startSec * 1000).toISOString().slice(0, 10);
  const prevStartDay = new Date(prevStartSec * 1000).toISOString().slice(0, 10);
  const todayDay = new Date(utcDayStartSec(0) * 1000).toISOString().slice(0, 10);
  const yesterdayDay = new Date(utcDayStartSec(-1) * 1000).toISOString().slice(0, 10);
  const rolling7Start = new Date(utcDayStartSec(-6) * 1000).toISOString().slice(0, 10);
  const rolling30Start = new Date(utcDayStartSec(-29) * 1000).toISOString().slice(0, 10);
  const wauAnchorStart = new Date(utcDayStartSec(-7) * 1000).toISOString().slice(0, 10);
  const mauAnchorStart = new Date(utcDayStartSec(-30) * 1000).toISOString().slice(0, 10);
  const weekFloorDay = new Date(utcDayStartSec(-63) * 1000).toISOString().slice(0, 10);

  const weekKeys = recentIsoWeeks(todayDay, 8);
  const monthKeys = recentUtcMonths(todayDay, 6);
  const monthFloorDay = `${monthKeys[0]}-01`;
  const earliestDay = [prevStartDay, mauAnchorStart, weekFloorDay, monthFloorDay].sort()[0];

  const [rawResult, anchor, pollResult, clientDataExists] = await Promise.all([
    db.prepare(
      `SELECT day, app, channel, os, bucket, hits
       FROM app_feed_requests_daily
       WHERE day >= ?${app ? ' AND app = ?' : ''}`
    ).bind(...(app ? [earliestDay, app] : [earliestDay])).all<AppFeedDailyRow>(),
    app ? getAppActivityAnchor(db, app) : Promise.resolve(null),
    db.prepare(
      `SELECT p.id, p.title, p.title_en, p.status, p.channels, p.close_at,
              (SELECT COUNT(*) FROM responses r WHERE r.poll_id = p.id ${app ? 'AND r.source_app = ?1' : "AND r.source_app != ''"}) AS responses,
              (SELECT COUNT(*) FROM events e WHERE e.poll_id = p.id AND e.type = 'pageview' ${app ? 'AND e.source_app = ?1' : "AND e.source_app != ''"}) AS pageviews
       FROM polls p
       WHERE ${app ? "p.apps = '' OR instr(',' || p.apps || ',', ',' || ?1 || ',') > 0" : "p.apps != '' OR p.channels != ''"}
       ORDER BY p.created_at DESC LIMIT 12`
    ).bind(...(app ? [app] : [])).all<{
      id: string; title: string; title_en: string; status: string; channels: string; close_at: number | null; responses: number; pageviews: number;
    }>(),
    db.prepare(
      `SELECT 1 AS ok FROM app_metrics_daily WHERE day >= ?${app ? ' AND app = ?' : ''} LIMIT 1`
    ).bind(...(app ? [startDay, app] : [startDay])).first<{ ok: number }>(),
  ]);

  const allRows: AppFeedDailyRow[] = (rawResult.results ?? []).map(r => ({
    day: r.day,
    app: r.app,
    channel: r.channel,
    os: r.os,
    bucket: r.bucket === 'legacy' ? 'legacy' : 'clean',
    hits: Number(r.hits || 0),
  }));

  const pollStats: AppActivityPollStat[] = (pollResult.results ?? [])
    .filter(r => r.responses > 0 || r.pageviews > 0 || r.status === 'open')
    .map(r => ({
      id: r.id,
      title: pick(locale, r.title, r.title_en),
      status: r.status,
      channels: r.channels || '',
      close_at: r.close_at,
      pageviews: Number(r.pageviews || 0),
      responses: Number(r.responses || 0),
    }));

  return buildAppRatioReport({
    allRows,
    days,
    startSec,
    startDay,
    prevStartDay,
    todayDay,
    yesterdayDay,
    rolling7Start,
    rolling30Start,
    wauAnchorStart,
    mauAnchorStart,
    weekKeys,
    monthKeys,
    bucket,
    osFilter: os,
    channelFilter: channel,
    anchor,
    pollStats,
    hasClientActivityData: Boolean(clientDataExists),
  });
}

function csvCell(v: string | number) {
  const s = String(v ?? '');
  const neutralized = /^[=+\-@]/.test(s) ? "'" + s : s;
  return /[,"\r\n]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized;
}

/** 导出渠道每日请求量、占比与锚点估算 CSV（含 BOM，Excel 直接打开不乱码） */
export async function exportAppRatioCsv(
  db: D1Database,
  opts: AppActivityQuery = {}
): Promise<string> {
  const days = normalizeDays(opts.days);
  const app = opts.app || '';
  const channel = opts.channel || '';
  const os = opts.os && ['iOS', 'Android', 'Other'].includes(opts.os) ? opts.os : '';
  const bucket: AppBucketFilter = opts.bucket === 'all' ? 'all' : 'clean';
  const startDay = new Date(utcDayStartSec(-(days - 1)) * 1000).toISOString().slice(0, 10);
  const todayDay = new Date(utcDayStartSec(0) * 1000).toISOString().slice(0, 10);

  const [rawResult, anchor] = await Promise.all([
    db.prepare(
      `SELECT day, app, channel, os, bucket, hits
       FROM app_feed_requests_daily
       WHERE day >= ?${app ? ' AND app = ?' : ''}
       ORDER BY day DESC, app, os, channel`
    ).bind(...(app ? [startDay, app] : [startDay])).all<AppFeedDailyRow>(),
    app ? getAppActivityAnchor(db, app) : Promise.resolve(null),
  ]);

  const rows: AppFeedDailyRow[] = (rawResult.results ?? []).map(r => ({
    day: r.day,
    app: r.app,
    channel: r.channel,
    os: r.os,
    bucket: r.bucket === 'legacy' ? 'legacy' : 'clean',
    hits: Number(r.hits || 0),
  }));

  const cal = anchor
    ? computePeriodCalibration({
        allAppRows: rows.filter(r => bucket === 'all' || r.bucket === 'clean'),
        startDay,
        todayDay,
        periodDays: 1,
        anchor,
        iosReported: anchor.iosDau,
        androidReported: anchor.androidDau,
      })
    : null;

  // Compute daily active-bucket total per (day, app) so each row includes its daily share %
  const dayAppTotals = new Map<string, number>();
  for (const r of rows) {
    if (bucket !== 'all' && r.bucket === 'legacy') continue;
    const k = `${r.day}|${r.app}`;
    dayAppTotals.set(k, (dayAppTotals.get(k) ?? 0) + r.hits);
  }

  const grouped = new Map<string, { day: string; app: string; os: string; channel: string; clean: number; legacy: number }>();
  for (const r of rows) {
    if (os && r.os !== os) continue;
    if (channel && (r.channel || 'unknown') !== channel) continue;
    const key = `${r.day}|${r.app}|${r.os}|${r.channel}`;
    const item = grouped.get(key) ?? { day: r.day, app: r.app, os: r.os, channel: r.channel || 'unknown', clean: 0, legacy: 0 };
    if (r.bucket === 'legacy') item.legacy += r.hits;
    else item.clean += r.hits;
    grouped.set(key, item);
  }

  const header = opts.locale === 'en'
    ? 'Date (UTC),App,Platform,Channel,Clean Requests,Daily Share %,Legacy Requests,Estimated DAU'
    : '日期(UTC),应用,平台,渠道,新版请求(3h),当日占比(%),旧版隔离(30m),估算DAU';
  const lines = [header];
  for (const r of grouped.values()) {
    const activeHits = bucket === 'all' ? r.clean + r.legacy : r.clean;
    const dayTotal = dayAppTotals.get(`${r.day}|${r.app}`) ?? 0;
    const share = dayTotal > 0 ? ((activeHits * 100) / dayTotal).toFixed(1) : '0.0';
    let est = '';
    if (cal && cal.mode !== 'none') {
      const isAnd = r.channel !== cal.iosAnchorChannel && (r.channel === cal.androidAnchorChannel || r.os === 'Android');
      const hitSplit = {
        ios: !isAnd && r.os === 'iOS' ? activeHits : 0,
        android: isAnd ? activeHits : 0,
        other: !isAnd && r.os !== 'iOS' ? activeHits : 0,
      };
      const out = estimateFromHits(cal, hitSplit);
      if (out) est = String(out.total);
    }
    lines.push([r.day, r.app, r.os, r.channel, r.clean, share, r.legacy, est].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ---------- 客户端匿名计数模式（原有 4.1.x–4.2.x / 多应用方案 B 完整保留） ---------- */

export interface ClientActivityDay {
  day: string;
  iosDau: number;
  androidDau: number;
  otherDau: number;
  totalDau: number;
  iosOpens: number;
  androidOpens: number;
  otherOpens: number;
  opens: number;
  requests: number;
}
export interface ClientActivityPeriodPoint {
  period: string;
  active: number;
  opens: number;
  requests: number;
  iosActive: number;
  androidActive: number;
}
export interface ClientActivityBreakdown {
  key: string;
  estDau: number;
  opens: number;
  requests: number;
  avgOpensPerUser: number;
  monthMau?: number;
}
export interface ClientActivityReport {
  days: ClientActivityDay[];
  todayDau: number;
  yesterdayDau: number;
  todayIosDau: number;
  todayAndroidDau: number;
  todayOpens: number;
  yesterdayOpens: number;
  todayRequests: number;
  todayAvgOpens: number;
  avgDau: number;
  prevAvgDau: number;
  dauDeltaPct: number | null;
  totalOpens: number;
  avgDailyOpens: number;
  avgOpensPerUser: number;
  opensDeltaPct: number | null;
  totalRequests: number;
  thisWeekKey: string;
  thisWeekWau: number;
  thisWeekOpens: number;
  thisMonthKey: string;
  thisMonthMau: number;
  thisMonthOpens: number;
  stickinessPct: number | null;
  weeklySeries: ClientActivityPeriodPoint[];
  monthlySeries: ClientActivityPeriodPoint[];
  osBreakdown: ClientActivityBreakdown[];
  channelBreakdown: ClientActivityBreakdown[];
  pollStats: AppActivityPollStat[];
  hasRatioData: boolean;
}

function buildMetricsFilter(opts: { app?: string; channel?: string; os?: string }) {
  const clauses: string[] = [];
  const binds: string[] = [];
  if (opts.app) { clauses.push('app = ?'); binds.push(opts.app); }
  if (opts.channel) { clauses.push('channel = ?'); binds.push(opts.channel); }
  if (opts.os) { clauses.push('os = ?'); binds.push(opts.os); }
  return { sql: clauses.length ? ' AND ' + clauses.join(' AND ') : '', binds };
}

/** 客户端匿名批次计数模式报告（日活 / 周活 / 月活 / 打开次数 / 平台渠道细分 / 问卷转化） */
export async function getClientActivityReport(
  db: D1Database,
  opts: AppActivityQuery = {}
): Promise<ClientActivityReport> {
  const days = normalizeDays(opts.days);
  const app = opts.app || '';
  const channel = opts.channel || '';
  const os = opts.os && ['iOS', 'Android', 'Other'].includes(opts.os) ? opts.os : '';
  const locale = opts.locale || 'zh';

  const startSec = utcDayStartSec(-(days - 1));
  const prevStartSec = utcDayStartSec(-(days * 2 - 1));
  const startDay = new Date(startSec * 1000).toISOString().slice(0, 10);
  const prevStartDay = new Date(prevStartSec * 1000).toISOString().slice(0, 10);
  const todayDay = new Date(utcDayStartSec(0) * 1000).toISOString().slice(0, 10);
  const yesterdayDay = new Date(utcDayStartSec(-1) * 1000).toISOString().slice(0, 10);

  const weekKeys = recentIsoWeeks(todayDay, 8);
  const monthKeys = recentUtcMonths(todayDay, 6);
  const thisWeekKey = weekKeys[weekKeys.length - 1];
  const thisMonthKey = monthKeys[monthKeys.length - 1];

  const flt = buildMetricsFilter({ app, channel, os });
  const weekPlaceholders = weekKeys.map(() => '?').join(',');
  const monthPlaceholders = monthKeys.map(() => '?').join(',');

  const [
    { results: metricRows },
    { results: prevRows },
    { results: weekRows },
    { results: monthRows },
    { results: pollRows },
    ratioExists,
  ] = await Promise.all([
    db.prepare(
      `SELECT day, channel, os, SUM(requests) AS requests, SUM(est_dau) AS est_dau, SUM(opens) AS opens
       FROM app_metrics_daily
       WHERE day >= ?${flt.sql}
       GROUP BY day, channel, os`
    ).bind(startDay, ...flt.binds).all<{ day: string; channel: string; os: string; requests: number; est_dau: number; opens: number }>(),
    db.prepare(
      `SELECT day, SUM(est_dau) AS est_dau, SUM(opens) AS opens
       FROM app_metrics_daily
       WHERE day >= ? AND day < ?${flt.sql}
       GROUP BY day`
    ).bind(prevStartDay, startDay, ...flt.binds).all<{ day: string; est_dau: number; opens: number }>(),
    db.prepare(
      `SELECT period, os, SUM(active) AS active, SUM(opens) AS opens, SUM(requests) AS requests
       FROM app_metrics_period
       WHERE granularity = 'week' AND period IN (${weekPlaceholders})${flt.sql}
       GROUP BY period, os`
    ).bind(...weekKeys, ...flt.binds).all<{ period: string; os: string; active: number; opens: number; requests: number }>(),
    db.prepare(
      `SELECT period, channel, os, SUM(active) AS active, SUM(opens) AS opens, SUM(requests) AS requests
       FROM app_metrics_period
       WHERE granularity = 'month' AND period IN (${monthPlaceholders})${flt.sql}
       GROUP BY period, channel, os`
    ).bind(...monthKeys, ...flt.binds).all<{ period: string; channel: string; os: string; active: number; opens: number; requests: number }>(),
    db.prepare(
      `SELECT p.id, p.title, p.title_en, p.status, p.channels, p.close_at,
              (SELECT COUNT(*) FROM responses r WHERE r.poll_id = p.id ${app ? 'AND r.source_app = ?1' : "AND r.source_app != ''"}) AS responses,
              (SELECT COUNT(*) FROM events e WHERE e.poll_id = p.id AND e.type = 'pageview' ${app ? 'AND e.source_app = ?1' : "AND e.source_app != ''"}) AS pageviews
       FROM polls p
       WHERE ${app ? "p.apps = '' OR instr(',' || p.apps || ',', ',' || ?1 || ',') > 0" : "p.apps != '' OR p.channels != ''"}
       ORDER BY p.created_at DESC LIMIT 12`
    ).bind(...(app ? [app] : [])).all<{
      id: string; title: string; title_en: string; status: string; channels: string; close_at: number | null; responses: number; pageviews: number;
    }>(),
    db.prepare(
      `SELECT 1 AS ok FROM app_feed_requests_daily WHERE day >= ? AND bucket = 'clean'${app ? ' AND app = ?' : ''} LIMIT 1`
    ).bind(...(app ? [startDay, app] : [startDay])).first<{ ok: number }>(),
  ]);

  const byDay = new Map<string, ClientActivityDay>();
  const byOs = new Map<string, { estDau: number; opens: number; requests: number }>();
  const byChannel = new Map<string, { estDau: number; opens: number; requests: number }>();
  for (let i = 0; i < days; i++) {
    const day = new Date((startSec + i * 86400) * 1000).toISOString().slice(0, 10);
    byDay.set(day, {
      day, iosDau: 0, androidDau: 0, otherDau: 0, totalDau: 0,
      iosOpens: 0, androidOpens: 0, otherOpens: 0, opens: 0, requests: 0,
    });
  }

  let totalRequests = 0;
  let totalOpens = 0;
  let sumDau = 0;
  for (const row of metricRows ?? []) {
    const reqs = Number(row.requests || 0);
    const dau = Number(row.est_dau || 0);
    const opens = Number(row.opens || 0);
    const point = byDay.get(row.day);
    if (point) {
      point.requests += reqs;
      point.totalDau += dau;
      point.opens += opens;
      if (row.os === 'iOS') { point.iosDau += dau; point.iosOpens += opens; }
      else if (row.os === 'Android') { point.androidDau += dau; point.androidOpens += opens; }
      else { point.otherDau += dau; point.otherOpens += opens; }
    }
    totalRequests += reqs;
    totalOpens += opens;
    sumDau += dau;
    const osKey = row.os || 'Other';
    const osEntry = byOs.get(osKey) ?? { estDau: 0, opens: 0, requests: 0 };
    osEntry.estDau += dau;
    osEntry.opens += opens;
    osEntry.requests += reqs;
    byOs.set(osKey, osEntry);

    const chKey = row.channel || 'unknown';
    const chEntry = byChannel.get(chKey) ?? { estDau: 0, opens: 0, requests: 0 };
    chEntry.estDau += dau;
    chEntry.opens += opens;
    chEntry.requests += reqs;
    byChannel.set(chKey, chEntry);
  }

  const series = [...byDay.values()];
  let activeDays = 0;
  for (const p of series) if (p.totalDau > 0 || p.opens > 0 || p.requests > 0) activeDays++;
  const avgDau = activeDays ? Math.round(sumDau / activeDays) : 0;
  const avgDailyOpens = activeDays ? Math.round(totalOpens / activeDays) : 0;
  const avgOpensPerUser = sumDau > 0 ? Math.round((totalOpens / sumDau) * 10) / 10 : 0;

  let prevSumDau = 0;
  let prevTotalOpens = 0;
  let prevActiveDays = 0;
  for (const row of prevRows ?? []) {
    const d = Number(row.est_dau || 0);
    const o = Number(row.opens || 0);
    prevSumDau += d;
    prevTotalOpens += o;
    if (d > 0 || o > 0) prevActiveDays++;
  }
  const prevAvgDau = prevActiveDays ? Math.round(prevSumDau / prevActiveDays) : 0;

  const today = byDay.get(todayDay) ?? {
    day: todayDay, iosDau: 0, androidDau: 0, otherDau: 0, totalDau: 0,
    iosOpens: 0, androidOpens: 0, otherOpens: 0, opens: 0, requests: 0,
  };
  const yesterday = byDay.get(yesterdayDay) ?? { totalDau: 0, opens: 0 };

  const weeklyMap = new Map<string, ClientActivityPeriodPoint>();
  for (const wk of weekKeys) weeklyMap.set(wk, { period: wk, active: 0, opens: 0, requests: 0, iosActive: 0, androidActive: 0 });
  for (const r of weekRows ?? []) {
    const p = weeklyMap.get(r.period);
    if (!p) continue;
    const act = Number(r.active || 0);
    p.active += act;
    p.opens += Number(r.opens || 0);
    p.requests += Number(r.requests || 0);
    if (r.os === 'iOS') p.iosActive += act;
    else if (r.os === 'Android') p.androidActive += act;
  }

  const monthlyMap = new Map<string, ClientActivityPeriodPoint>();
  const channelMonthMau = new Map<string, number>();
  for (const mo of monthKeys) monthlyMap.set(mo, { period: mo, active: 0, opens: 0, requests: 0, iosActive: 0, androidActive: 0 });
  for (const r of monthRows ?? []) {
    const p = monthlyMap.get(r.period);
    const act = Number(r.active || 0);
    if (p) {
      p.active += act;
      p.opens += Number(r.opens || 0);
      p.requests += Number(r.requests || 0);
      if (r.os === 'iOS') p.iosActive += act;
      else if (r.os === 'Android') p.androidActive += act;
    }
    if (r.period === thisMonthKey) {
      const chKey = r.channel || 'unknown';
      channelMonthMau.set(chKey, (channelMonthMau.get(chKey) ?? 0) + act);
    }
  }

  const thisWeek = weeklyMap.get(thisWeekKey)!;
  const thisMonth = monthlyMap.get(thisMonthKey)!;
  const stickinessPct = thisMonth.active > 0 && avgDau > 0
    ? Math.min(100, Math.round((avgDau / thisMonth.active) * 100))
    : null;

  const sortOs = (m: Map<string, { estDau: number; opens: number; requests: number }>): ClientActivityBreakdown[] =>
    [...m.entries()].map(([key, v]) => ({
      key,
      ...v,
      avgOpensPerUser: v.estDau > 0 ? Math.round((v.opens / v.estDau) * 10) / 10 : 0,
    })).sort((a, b) => b.estDau - a.estDau || b.opens - a.opens);

  const sortCh = (m: Map<string, { estDau: number; opens: number; requests: number }>): ClientActivityBreakdown[] =>
    [...m.entries()].map(([key, v]) => ({
      key,
      ...v,
      avgOpensPerUser: v.estDau > 0 ? Math.round((v.opens / v.estDau) * 10) / 10 : 0,
      monthMau: channelMonthMau.get(key) ?? 0,
    })).sort((a, b) => b.estDau - a.estDau || b.opens - a.opens);

  const pollStats: AppActivityPollStat[] = (pollRows ?? [])
    .filter(r => r.responses > 0 || r.pageviews > 0 || r.status === 'open')
    .map(r => ({
      id: r.id,
      title: pick(locale, r.title, r.title_en),
      status: r.status,
      channels: r.channels || '',
      close_at: r.close_at,
      pageviews: Number(r.pageviews || 0),
      responses: Number(r.responses || 0),
    }));

  return {
    days: series,
    todayDau: today.totalDau,
    yesterdayDau: yesterday.totalDau,
    todayIosDau: today.iosDau,
    todayAndroidDau: today.androidDau,
    todayOpens: today.opens,
    yesterdayOpens: yesterday.opens,
    todayRequests: today.requests,
    todayAvgOpens: today.totalDau > 0 ? Math.round((today.opens / today.totalDau) * 10) / 10 : 0,
    avgDau,
    prevAvgDau,
    dauDeltaPct: deltaPct(avgDau, prevAvgDau),
    totalOpens,
    avgDailyOpens,
    avgOpensPerUser,
    opensDeltaPct: deltaPct(totalOpens, prevTotalOpens),
    totalRequests,
    thisWeekKey,
    thisWeekWau: thisWeek.active,
    thisWeekOpens: thisWeek.opens,
    thisMonthKey,
    thisMonthMau: thisMonth.active,
    thisMonthOpens: thisMonth.opens,
    stickinessPct,
    weeklySeries: [...weeklyMap.values()],
    monthlySeries: [...monthlyMap.values()],
    osBreakdown: sortOs(byOs),
    channelBreakdown: sortCh(byChannel),
    pollStats,
    hasRatioData: Boolean(ratioExists),
  };
}

/** 导出客户端匿名计数模式每日明细 CSV（含 BOM） */
export async function exportClientActivityCsv(
  db: D1Database,
  opts: AppActivityQuery = {}
): Promise<string> {
  const days = normalizeDays(opts.days);
  const startDay = new Date(utcDayStartSec(-(days - 1)) * 1000).toISOString().slice(0, 10);
  const flt = buildMetricsFilter({
    app: opts.app || '',
    channel: opts.channel || '',
    os: opts.os && ['iOS', 'Android', 'Other'].includes(opts.os) ? opts.os : '',
  });
  const { results } = await db.prepare(
    `SELECT day, app, os, channel, est_dau, opens, requests
     FROM app_metrics_daily
     WHERE day >= ?${flt.sql}
     ORDER BY day DESC, app, os, channel`
  ).bind(startDay, ...flt.binds).all<{
    day: string; app: string; os: string; channel: string; est_dau: number; opens: number; requests: number;
  }>();
  const header = opts.locale === 'en'
    ? 'Date (UTC),App,Platform,Channel,DAU,Opens,Opens/DAU,Requests'
    : '日期(UTC),应用,平台,渠道,日活(DAU),打开次数,人均打开,拉取次数';
  const lines = [header];
  for (const r of results ?? []) {
    const dau = Number(r.est_dau || 0);
    const opens = Number(r.opens || 0);
    const avg = dau > 0 ? (opens / dau).toFixed(1) : '0';
    lines.push([r.day, r.app, r.os, r.channel || 'unknown', dau, opens, avg, Number(r.requests || 0)].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Explains the same eligibility rules used by listForAppFeed before pagination. */
export function appFeedStatus(poll: PollRow, app: string, channel: string, now: number) {
  if (poll.status !== 'open') return poll.status;
  if (poll.close_at !== null && poll.close_at <= now) return 'expired';
  if (poll.apps && !poll.apps.split(',').includes(app)) return 'app';
  if (poll.channels && !poll.channels.split(',').includes(channel)) return 'channel';
  if (poll.visibility === 'unlisted' && !poll.apps && !poll.channels) return 'unlisted';
  return 'eligible';
}

export interface AppSourceCount extends AppSource {
  responses: number;
  pageviews: number;
}

export async function getAppSourceCounts(db: D1Database, pollId: string): Promise<AppSourceCount[]> {
  const { results } = await db.prepare(
    `WITH counts AS (
       SELECT source_app AS app, source_channel AS channel, COUNT(*) AS responses, 0 AS pageviews
       FROM responses WHERE poll_id = ?1 GROUP BY source_app, source_channel
       UNION ALL
       SELECT source_app, source_channel, 0, COUNT(*)
       FROM events WHERE poll_id = ?1 AND type = 'pageview' AND (source_app <> '' OR source_channel <> '')
       GROUP BY source_app, source_channel
     )
     SELECT app, channel, SUM(responses) AS responses, SUM(pageviews) AS pageviews
     FROM counts GROUP BY app, channel
     ORDER BY (app = '' AND channel = ''), responses DESC, pageviews DESC, app, channel`
  ).bind(pollId).all<AppSourceCount>();
  return results;
}

export interface CrossRow { label: string; counts: Record<string, number>; total: number }
export interface CrossQuestion { id: string; title: string; rows: CrossRow[] }
export interface CrossAnalysis { cross: CrossQuestion[]; crossLang: CrossQuestion[]; extraDist: Record<string, Record<string, number>> }

/** 交叉分析：选项 × 设备 / 选项 × 语言 + 自定义维度（extra JSON）分布 */
export async function getCrossAnalysis(db: D1Database, poll: PollRow, locale = 'zh', dimension?: 'device' | 'lang'): Promise<CrossAnalysis> {
  const questions = await getQuestions(db, poll.id);
  const optionsMap = await getOptionsByQuestionIds(db, questions.map((q) => q.id));
  const choice = questions.filter((q) => q.type !== 'text');
  const axes = (['device','lang'] as const).filter(axis => !dimension || axis === dimension);
  const columns = axes.map(axis => 'r.' + axis).join(', ');
  const { results } = await db.prepare(
    `SELECT a.question_id AS qid, a.option_id AS oid, ${columns}, COUNT(*) AS n
     FROM answers a JOIN responses r ON r.id=a.response_id
     WHERE r.poll_id=? AND a.option_id IS NOT NULL
     GROUP BY a.question_id, a.option_id, ${columns}`
  ).bind(poll.id).all<{ qid: string; oid: string; device: string; lang: string; n: number }>();
  type Counts = Map<string, Map<string, Map<string, number>>>;
  const perQ: Counts = new Map();
  const perQLang: Counts = new Map();
  for (const row of results) {
    const { qid, oid, n } = row;
    for (const axis of axes) {
      const byQuestion = axis === 'device' ? perQ : perQLang;
      const byOption = byQuestion.get(qid) ?? new Map();
      const counts = byOption.get(oid) ?? new Map();
      const key = row[axis] || 'unknown';
      counts.set(key, (counts.get(key) ?? 0) + n);
      byOption.set(oid, counts);
      byQuestion.set(qid, byOption);
    }
  }
  const crossRows = (qm: Map<string, Map<string, Map<string, number>>>) => choice.map((q) => {
    const opts = optionsMap.get(q.id) ?? [];
    const qm2 = qm.get(q.id) ?? new Map();
    const rows: CrossRow[] = opts.map((o) => {
      const dm = qm2.get(o.id) ?? new Map();
      let total = 0;
      const counts: Record<string, number> = {};
      for (const [d, c] of dm) {
        counts[d] = c;
        total += c;
      }
      return { label: pick(locale, o.label, o.label_en), counts, total };
    }).filter((r) => r.total > 0);
    return { id: q.id, title: pick(locale, q.title, q.title_en), rows };
  }).filter((x) => x.rows.length);
  const cross = dimension === 'lang' ? [] : crossRows(perQ);
  const crossLang = dimension === 'device' ? [] : crossRows(perQLang);

  const extraDist: CrossAnalysis['extraDist'] = Object.create(null);
  const keys = poll.extra_keys.split(',').filter(isMetricKey);
  if (keys.length) {
    const { results: sources } = await db.prepare(
      `SELECT item.key AS key, item.value AS value, COUNT(*) AS n
       FROM events e, json_each(CASE WHEN json_valid(e.extra) THEN e.extra ELSE '{}' END) item
       WHERE e.poll_id=? AND e.type='pageview' AND e.extra!='{}' AND item.type='text'
         AND item.key IN (${keys.map(() => '?').join(',')}) AND length(item.value) BETWEEN 1 AND 32
       GROUP BY item.key, item.value ORDER BY item.key, n DESC, item.value`
    ).bind(poll.id, ...keys).all<{key: string; value: string; n: number}>();
    for (const {key, value, n} of sources) {
      if (!isMetricValue(value)) continue;
      const values = extraDist[key] ??= Object.create(null);
      values[value] = n;
    }
  }
  return { cross, crossLang, extraDist };
}

/** CSV 导出：答卷长表（一行一答案），UTF-8 BOM 便于 Excel 直接打开 */
export async function exportPollCsv(db: D1Database, pollId: string, locale = 'zh',
  scope: 'workspace' | 'creator' = 'workspace', filters?: ResultFilters): Promise<string | null> {
  const poll = await getPoll(db, pollId);
  if (!poll) return null;
  const questions = await getQuestions(db, pollId);
  const optionsMap = await getOptionsByQuestionIds(db, questions.map((q) => q.id));
  const labelOf = new Map<string, string>();
  const pathOf = new Map<string, string>();
  for (const list of optionsMap.values()) {
    const byId = new Map(list.map((option) => [option.id, option]));
    for (const option of list) labelOf.set(option.id, pick(locale, option.label, option.label_en));
    for (const option of list) {
      const parts: string[] = [];
      const seen = new Set<string>();
      let node: OptionRow | undefined = option;
      while (node && !seen.has(node.id)) {
        seen.add(node.id);
        parts.push(labelOf.get(node.id)!);
        node = node.parent_id ? byId.get(node.parent_id) : undefined;
      }
      pathOf.set(option.id, parts.reverse().join(' → '));
    }
  }
  const qTitle = new Map(questions.map((q) => [q.id, pick(locale, q.title, q.title_en)]));
  const selection = responseWhere(filters);
  const { results: rows } = await db.prepare(
    `SELECT r.id, r.created_at, r.lang, r.country, r.device, r.browser, r.os, r.source_app, r.source_channel,
            a.question_id, a.option_id, a.text_value
     FROM responses r LEFT JOIN answers a ON a.response_id=r.id
     WHERE r.poll_id=?${selection.clause} ORDER BY r.created_at, r.id, a.id`
  ).bind(pollId, ...selection.values).all<{id: string; created_at: number; lang: string; country: string; device: string;
    browser: string; os: string; source_app: string; source_channel: string;
    question_id: string | null; option_id: string | null; text_value: string | null}>();
  const cell = (value: string) => {
    const safe = /^(?:[\t\r\n]|\s*[=+@-])/.test(value) ? "'" + value : value;
    return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
  };
  const includeDimensions = scope === 'workspace';
  const dimensionColumns = includeDimensions ? ',country,device,browser,os' : '';
  const sourceColumns = includeDimensions ? ',source_app,source_channel' : '';
  const lines = [`response_id,submitted_at,lang${dimensionColumns},question,answer,question_id,option_id,option_path${sourceColumns}`];
  for (const r of rows) {
    const title = r.question_id ? qTitle.get(r.question_id) ?? r.question_id : '(no answers)';
    const answer = r.option_id ? labelOf.get(r.option_id) ?? r.option_id : r.text_value ?? '';
    const path = r.option_id ? pathOf.get(r.option_id) ?? '' : '';
    const dims = includeDimensions ? [r.country, r.device, r.browser, r.os] : [];
    const source = includeDimensions ? [r.source_app, r.source_channel] : [];
    lines.push([r.id, new Date(r.created_at * 1000).toISOString(), r.lang, ...dims,
      title, answer, r.question_id ?? '', r.option_id ?? '', path, ...source].map(cell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export async function deletePoll(db: D1Database, id: string): Promise<void> {
  await db.batch(['events','event_daily','polls'].map(table =>
    db.prepare(`DELETE FROM ${table} WHERE ${table === 'polls' ? 'id' : 'poll_id'}=?`).bind(id)));
}

/** 写入答卷：业务预检 + 一个事务写入答卷、答案与 respond 事件；唯一约束兜底 */
const registeredApp = "COALESCE((SELECT slug FROM registry WHERE kind = 'app' AND slug = ?), '')";
const registeredChannel = "COALESCE((SELECT slug FROM registry WHERE kind = 'channel' AND slug = ?), '')";

export async function respondToPoll(
  db: D1Database,
  poll: PollRow,
  voterHash: string,
  vid: string,
  dims: RespondDims,
  answers: AnswerInput[],
  sessionId: string,
  source: AppSource
): Promise<{ ok: true; receipt: string } | { ok: false; reason: 'already_responded' | 'poll_closed'; receipt?: string }> {
  const previous = await getReceipt(db, poll.id, voterHash);
  if (previous) return { ok: false, reason: 'already_responded', receipt: previous };

  const responseId = crypto.randomUUID();
  const ts = nowSec();
  const stmts: D1PreparedStatement[] = [];
  stmts.push(db.prepare(
    `INSERT INTO responses (id, poll_id, voter_hash, country, device, browser, os, lang, created_at, source_app, source_channel)
     SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ${registeredApp}, ${registeredChannel} FROM polls
     WHERE id=? AND status='open' AND (close_at IS NULL OR close_at>unixepoch())`
  ).bind(responseId, voterHash, dims.country, dims.device, dims.browser, dims.os, dims.lang, ts, source.app, source.channel, poll.id));
  for (const a of answers) {
    for (const oid of a.optionIds ?? []) {
      stmts.push(db.prepare(
        'INSERT INTO answers (response_id, question_id, option_id, created_at) SELECT id, ?, ?, ? FROM responses WHERE id=?'
      ).bind(a.questionId, oid, ts, responseId));
    }
    if (a.text != null) {
      stmts.push(db.prepare(
        'INSERT INTO answers (response_id, question_id, text_value, created_at) SELECT id, ?, ?, ? FROM responses WHERE id=?'
      ).bind(a.questionId, a.text, ts, responseId));
    }
  }
  stmts.push(db.prepare(
    `INSERT INTO events (type, poll_id, path, visitor_id, session_id, country, device, browser, os, lang, ts, source_app, source_channel)
     SELECT 'respond', poll_id, ?, ?, ?, country, device, browser, os, lang, created_at, source_app, source_channel
     FROM responses WHERE id=?`
  ).bind('/p/' + poll.id, vid, sessionId, responseId));

  try {
    const [insert] = await db.batch(stmts);
    if (!insert.meta.changes) return { ok: false, reason: 'poll_closed' };
  } catch (e) {
    const concurrent = await getReceipt(db, poll.id, voterHash);
    if (concurrent) return { ok: false, reason: 'already_responded', receipt: concurrent };
    throw e;
  }
  return { ok: true, receipt: responseId };
}

export interface ResultOption { id: string; label: string; count: number; percent: number; children: ResultOption[] }
export interface ResultQuestion {
  id: string; type: string; title: string; required: boolean; answerCount: number;
  maxChoices?: number; options?: ResultOption[]; texts?: { text: string; ts: number }[];
}
export interface ResultsPayload {
  total: number;
  breakdown: Record<string, Record<string, number>>;
  questions: ResultQuestion[];
}

/** 按语言取显示文本：en 且有翻译用翻译，否则回退中文 */
export function pick(locale: string, zh: string, en: string): string {
  return locale === 'en' && en ? en : zh;
}

async function responseDimensions(db: D1Database, pollId: string, filters?: ResultFilters) {
  const breakdown: Record<string, Record<string, number>> = { device: {}, browser: {}, os: {}, country: {}, lang: {} };
  const selection = responseWhere(filters);
  const { results: dimRows } = await db.prepare(
    `SELECT device, browser, os, country, lang, COUNT(*) AS c
     FROM responses r WHERE r.poll_id = ?${selection.clause} GROUP BY device, browser, os, country, lang`
  ).bind(pollId, ...selection.values).all();
  let total = 0;
  for (const row of (dimRows ?? []) as unknown as Record<string, string | number>[]) {
    total += Number(row.c);
    for (const key of ['device', 'browser', 'os', 'country', 'lang'] as const) {
      const v = String(row[key] || 'unknown');
      breakdown[key][v] = (breakdown[key][v] ?? 0) + Number(row.c);
    }
  }
  for (const key of Object.keys(breakdown)) {
    breakdown[key] = Object.fromEntries(
      Object.entries(breakdown[key]).sort((a, b) => b[1] - a[1]).slice(0, 24)
    );
  }

  return { total, breakdown };
}

export async function getBreakdown(db: D1Database, pollId: string) {
  return (await responseDimensions(db, pollId)).breakdown;
}

/**
 * 结果聚合：每题各选项计数（级联聚合为树）、答卷维度构成、
 * includeText 时附带文本答案内容（仅管理端）。
 * locale 用于按语言输出题干与选项文本。
 */
export async function buildResults(db: D1Database, poll: PollRow, includeText: boolean, locale = 'zh',
  definitions?: { questions: QuestionRow[]; optionsMap: Map<string, OptionRow[]> }, filters?: ResultFilters): Promise<ResultsPayload> {
  const questions = definitions?.questions ?? await getQuestions(db, poll.id);
  const optionsMap = definitions?.optionsMap ?? await getOptionsByQuestionIds(db, questions.map((q) => q.id));
  const multiIds = questions.filter(q => q.type === 'multi').map(q => q.id);
  const marks = (ids: unknown[]) => ids.map(() => '?').join(',');
  const selection = responseWhere(filters);
  const filtered = selection.values.length > 0;
  const answerTable = filtered ? 'matched_answers' : 'answers';
  const matchingAnswers = filtered ? `WITH matched_answers AS (
    SELECT a.question_id, a.option_id, a.response_id FROM responses r JOIN answers a ON a.response_id=r.id
    WHERE r.poll_id=?${selection.clause}
  )` : '';
  const bindings = filtered ? [poll.id, ...selection.values] : [];
  // Every selected multi-choice option is a separate row. Count its respondents once.
  const multiTotals = multiIds.length ? `UNION ALL SELECT question_id, NULL, COUNT(DISTINCT response_id), 1
    FROM ${answerTable} WHERE question_id IN (${marks(multiIds)}) GROUP BY question_id` : '';
  const [dimensions, groups] = await Promise.all([
    responseDimensions(db, poll.id, filters),
    db.prepare(
      `${matchingAnswers}
       SELECT question_id AS qid, option_id AS oid, COUNT(*) AS count, 0 AS multi_total
       FROM ${answerTable} WHERE question_id IN (${marks(questions)}) GROUP BY question_id, option_id
       ${multiTotals}`
    ).bind(...bindings, ...questions.map(q => q.id), ...multiIds).all<{qid: string; oid: string | null; count: number; multi_total: number}>(),
  ]);
  const { total, breakdown } = dimensions;
  const counts = new Map<string, number>();
  const respondents = new Map<string, number>();
  const isMulti = new Set(multiIds);
  for (const row of groups.results) {
    if (row.multi_total || !isMulti.has(row.qid)) {
      respondents.set(row.qid, (respondents.get(row.qid) ?? 0) + row.count);
    }
    if (row.oid) counts.set(row.qid + ':' + row.oid, row.count);
  }
  const questionsOut: ResultQuestion[] = [];
  for (const q of questions) {
    const n = respondents.get(q.id) ?? 0;
    if (q.type === 'text') {
      let texts: ResultQuestion['texts'];
      if (includeText) {
        const { results } = await db.prepare(
          `SELECT a.text_value AS text, a.created_at AS ts
           FROM answers a JOIN responses r ON r.id = a.response_id
           WHERE a.question_id = ? AND a.text_value IS NOT NULL AND r.poll_id = ?${selection.clause}
           ORDER BY a.created_at DESC LIMIT 200`
        ).bind(q.id, poll.id, ...selection.values).all<{text: string; ts: number}>();
        texts = results ?? [];
      }
      questionsOut.push({
        id: q.id, type: q.type, title: pick(locale, q.title, q.title_en), required: !!q.required,
        answerCount: n, ...(texts ? { texts } : {}),
      });
      continue;
    }
    const opts = optionsMap.get(q.id) ?? [];
    const byId = new Map<string, ResultOption>();
    for (const o of opts) {
      byId.set(o.id, { id: o.id, label: pick(locale, o.label, o.label_en), count: counts.get(`${q.id}:${o.id}`) ?? 0, percent: 0, children: [] });
    }
    const roots: ResultOption[] = [];
    for (const o of opts) {
      const node = byId.get(o.id)!;
      const parent = o.parent_id ? byId.get(o.parent_id) : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    // 非叶子节点的计数 = 所有叶子后代之和（级联语义：作答落在叶子）
    const sumUp = (node: ResultOption): number => {
      node.count += node.children.reduce((sum, child) => sum + sumUp(child), 0);
      node.percent = n ? Math.round(node.count * 100 / n) : 0;
      return node.count;
    };
    for (const root of roots) sumUp(root);
    questionsOut.push({
      id: q.id, type: q.type, title: pick(locale, q.title, q.title_en), required: !!q.required,
      answerCount: n, maxChoices: q.max_choices, options: roots,
    });
  }
  return { total, breakdown, questions: questionsOut };
}

export async function insertEvent(db: D1Database, e: {
  type: string; pollId: string; path: string; visitorId: string; sessionId: string;
  country: string; device: string; browser: string; os: string;
  lang: string; screen: string; referrer: string; extra: string; source: AppSource;
}): Promise<void> {
  await db.prepare(
    `INSERT INTO events (type, poll_id, path, visitor_id, session_id, country, device, browser, os, lang, screen, referrer, extra, ts, source_app, source_channel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${registeredApp}, ${registeredChannel})`
  ).bind(
    e.type, e.pollId, e.path, e.visitorId, e.sessionId,
    e.country, e.device, e.browser, e.os, e.lang, e.screen, e.referrer, e.extra, nowSec(), e.source.app, e.source.channel
  ).run();
}

/** 管理端导出：问卷结构及所选答卷 */
export async function exportPoll(db: D1Database, pollId: string, filters?: ResultFilters): Promise<unknown | null> {
  const poll = await getPoll(db, pollId);
  if (!poll) return null;
  const { owner_browser_hash, owner_link_nonce, ...publicMetadata } = poll;
  const questions = await getQuestions(db, pollId);
  const optionsMap = await getOptionsByQuestionIds(db, questions.map((q) => q.id));
  const selection = responseWhere(filters);
  const [responses, answers] = await db.batch([
    db.prepare(`SELECT r.* FROM responses r WHERE r.poll_id = ?${selection.clause} ORDER BY r.created_at`)
      .bind(pollId, ...selection.values),
    db.prepare(`SELECT a.* FROM answers a JOIN responses r ON r.id = a.response_id WHERE r.poll_id = ?${selection.clause} ORDER BY a.id`)
      .bind(pollId, ...selection.values),
  ]);
  return {
    poll: publicMetadata,
    questions: questions.map((q) => ({ ...q, options: optionsMap.get(q.id) ?? [] })),
    responses: responses.results,
    answers: answers.results,
    exportedAt: nowSec(),
  };
}

export interface DailyPoint { day: string; responses: number; pageviews: number }

// Cron finalizes complete UTC days together. After the most recent stored day,
// include raw events as well, even when the daily job is several days behind.
function pageviewDays(filters?: ResultFilters) {
  const selection = resultDimensionWhere(filters, '', 4);
  const archived = usesArchivedPageviews(filters);
  const floor = archived ? "MAX(?2,COALESCE((SELECT unixepoch(MAX(d),'+1 day') FROM archived),0))" : '?2';
  const recent = `SELECT date(ts,'unixepoch') AS d, COUNT(*) AS c
    FROM events WHERE poll_id=?1 AND type='pageview' AND ts>=${floor}
    AND (?3 IS NULL OR ts<?3)${selection.clause} GROUP BY d`;
  const sql = archived ? `WITH archived AS (
    SELECT day AS d, SUM(pv) AS c FROM event_daily
    WHERE poll_id=?1 AND type='pageview' AND day>=date(?2,'unixepoch') AND day<date('now')
    AND (?3 IS NULL OR day<=date(?3-1,'unixepoch'))${selection.clause} GROUP BY day
  ) SELECT d,c FROM archived UNION ALL ${recent}` : recent;
  return { sql, values: selection.values };
}
/** 近 N 天每日答卷数与浏览量（UTC 日界，用于后台趋势图表） */
export async function getDailySeries(db: D1Database, pollId: string, days = 14, filters?: ResultFilters): Promise<DailyPoint[]> {
  const todayEnd = utcDayStartSec(1);
  const bounds = resultDateBounds(filters);
  const endSec = Math.min(todayEnd, bounds.end ?? todayEnd);
  const startSec = Math.max(endSec - days * 86400, bounds.start ?? -Infinity);
  if (startSec >= endSec) return [];
  const selection = resultDimensionWhere(filters, 'r.');
  const pv = pageviewDays(filters);
  const [respRows, pvRows] = await Promise.all([
    db.prepare(
      `SELECT date(r.created_at, 'unixepoch') AS d, COUNT(*) AS c
       FROM responses r WHERE r.poll_id = ? AND r.created_at >= ? AND r.created_at < ?${selection.clause} GROUP BY d`
    ).bind(pollId, startSec, endSec, ...selection.values).all<{ d: string; c: number }>(),
    db.prepare(pv.sql).bind(pollId, startSec, endSec, ...pv.values).all<{ d: string; c: number }>(),
  ]);
  const respMap = new Map(respRows.results.map(r => [r.d, r.c]));
  const pvMap = new Map(pvRows.results.map(r => [r.d, r.c]));
  const out: DailyPoint[] = [];
  for (let sec = startSec; sec < endSec; sec += 86400) {
    const day = new Date(sec * 1000).toISOString().slice(0, 10);
    out.push({ day, responses: respMap.get(day) ?? 0, pageviews: pvMap.get(day) ?? 0 });
  }
  return out;
}

/** 某问卷的累计页面浏览量（events 明细；历史数据以 event_daily 为准） */
export async function getPollPageviews(db: D1Database, pollId: string, filters?: ResultFilters): Promise<number> {
  const { start, end } = resultDateBounds(filters);
  const pv = pageviewDays(filters);
  const row = await db.prepare(
    'SELECT SUM(c) AS n FROM (' + pv.sql + ')'
  ).bind(pollId, start ?? 0, end, ...pv.values).first<{ n: number }>();
  return row?.n ?? 0;
}
